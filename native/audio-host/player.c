#include "player.h"

#include "../vendor/miniaudio/miniaudio.h"

#include <stdio.h>
#include <stdlib.h>
#include <string.h>

typedef struct audio_asset {
    char *id;
    ma_sound prototype;
    unsigned int voice_refs;
    int retired;
    struct audio_asset *next;
} audio_asset;

typedef struct {
    ma_sound sound;
    audio_asset *asset;
    char *group;
    unsigned long long serial;
    int active;
} audio_voice;

struct audio_player {
    ma_engine engine;
    audio_asset *assets;
    audio_asset *retired_assets;
    audio_voice voices[AUDIO_MAX_VOICES];
    unsigned long long next_serial;
    float master_gain;
    int muted;
};

static void set_error(char *error, size_t error_size, const char *message)
{
    if (error != NULL && error_size > 0) {
        (void)snprintf(error, error_size, "%s", message);
    }
}

static char *copy_string(const char *value)
{
    const size_t size = strlen(value) + 1;
    char *copy = (char *)malloc(size);

    if (copy != NULL) {
        memcpy(copy, value, size);
    }
    return copy;
}

static void destroy_asset(audio_asset *asset)
{
    if (asset == NULL) {
        return;
    }
    ma_sound_uninit(&asset->prototype);
    free(asset->id);
    free(asset);
}

static audio_asset *detach_asset(audio_asset **head, const char *id)
{
    audio_asset **cursor = head;

    while (*cursor != NULL) {
        audio_asset *candidate = *cursor;
        if (strcmp(candidate->id, id) == 0) {
            *cursor = candidate->next;
            candidate->next = NULL;
            return candidate;
        }
        cursor = &candidate->next;
    }
    return NULL;
}

static audio_asset *find_asset(audio_asset *head, const char *id)
{
    while (head != NULL) {
        if (strcmp(head->id, id) == 0) {
            return head;
        }
        head = head->next;
    }
    return NULL;
}

static void append_asset(audio_asset **head, audio_asset **tail, audio_asset *asset)
{
    asset->next = NULL;
    if (*tail == NULL) {
        *head = asset;
    } else {
        (*tail)->next = asset;
    }
    *tail = asset;
}

static void collect_retired_assets(audio_player *player)
{
    audio_asset **cursor = &player->retired_assets;

    while (*cursor != NULL) {
        audio_asset *asset = *cursor;
        if (asset->voice_refs == 0) {
            *cursor = asset->next;
            destroy_asset(asset);
        } else {
            cursor = &asset->next;
        }
    }
}

static void retire_asset(audio_player *player, audio_asset *asset)
{
    if (asset == NULL) {
        return;
    }
    asset->retired = 1;
    if (asset->voice_refs == 0) {
        destroy_asset(asset);
        return;
    }
    asset->next = player->retired_assets;
    player->retired_assets = asset;
}

static void retire_asset_list(audio_player *player, audio_asset *assets)
{
    while (assets != NULL) {
        audio_asset *next = assets->next;
        assets->next = NULL;
        retire_asset(player, assets);
        assets = next;
    }
}

static audio_asset *load_asset(
    audio_player *player,
    const audio_asset_input *input,
    char *error,
    size_t error_size)
{
    audio_asset *asset = (audio_asset *)calloc(1, sizeof(*asset));
    ma_result load_result;

    if (asset == NULL) {
        set_error(error, error_size, "out of memory");
        return NULL;
    }
    asset->id = copy_string(input->id);
    if (asset->id == NULL) {
        free(asset);
        set_error(error, error_size, "out of memory");
        return NULL;
    }
    load_result = ma_sound_init_from_file(
        &player->engine,
        input->path,
        MA_SOUND_FLAG_DECODE | MA_SOUND_FLAG_NO_SPATIALIZATION,
        NULL,
        NULL,
        &asset->prototype);
    if (load_result != MA_SUCCESS) {
        set_error(error, error_size, ma_result_description(load_result));
        free(asset->id);
        free(asset);
        return NULL;
    }
    return asset;
}

static void release_voice(audio_player *player, audio_voice *voice)
{
    if (!voice->active) {
        return;
    }
    ma_sound_uninit(&voice->sound);
    free(voice->group);
    if (voice->asset != NULL && voice->asset->voice_refs > 0) {
        voice->asset->voice_refs--;
    }
    memset(voice, 0, sizeof(*voice));
    collect_retired_assets(player);
}

static void reclaim_completed_voices(audio_player *player)
{
    size_t index;

    for (index = 0; index < AUDIO_MAX_VOICES; ++index) {
        audio_voice *voice = &player->voices[index];
        if (voice->active && ma_sound_at_end(&voice->sound)) {
            release_voice(player, voice);
        }
    }
}

static audio_voice *select_voice_slot(audio_player *player)
{
    audio_voice *oldest = NULL;
    size_t index;

    for (index = 0; index < AUDIO_MAX_VOICES; ++index) {
        audio_voice *voice = &player->voices[index];
        if (!voice->active) {
            return voice;
        }
        if (oldest == NULL || voice->serial < oldest->serial) {
            oldest = voice;
        }
    }
    release_voice(player, oldest);
    return oldest;
}

static int group_is_active(const audio_player *player, const char *group)
{
    size_t index;

    for (index = 0; index < AUDIO_MAX_VOICES; ++index) {
        const audio_voice *voice = &player->voices[index];
        if (voice->active && strcmp(voice->group, group) == 0) {
            return 1;
        }
    }
    return 0;
}

audio_player *audio_player_create(char *error, size_t error_size)
{
    audio_player *player = (audio_player *)calloc(1, sizeof(*player));
    ma_result engine_result;

    if (player == NULL) {
        set_error(error, error_size, "out of memory");
        return NULL;
    }
    engine_result = ma_engine_init(NULL, &player->engine);
    if (engine_result != MA_SUCCESS) {
        set_error(error, error_size, ma_result_description(engine_result));
        free(player);
        return NULL;
    }
    player->master_gain = 1.0f;
    player->next_serial = 1;
    return player;
}

void audio_player_replace_assets(
    audio_player *player,
    const audio_asset_batch *batch,
    audio_asset_result_fn result,
    void *user_data)
{
    audio_asset *candidates = NULL;
    audio_asset *candidate_tail = NULL;
    audio_asset *replacement = NULL;
    audio_asset *replacement_tail = NULL;
    size_t index;

    if (player == NULL || batch == NULL) {
        return;
    }
    for (index = 0; index < batch->sound_count; ++index) {
        char error[256] = {0};
        audio_asset *asset = load_asset(player, &batch->sounds[index], error, sizeof(error));
        if (asset == NULL) {
            if (result != NULL) {
                result(user_data, batch->sounds[index].id, 0, error);
            }
        } else {
            append_asset(&candidates, &candidate_tail, asset);
            if (result != NULL) {
                result(user_data, asset->id, 1, "");
            }
        }
    }

    for (index = 0; index < batch->sound_count; ++index) {
        const char *id = batch->sounds[index].id;
        audio_asset *asset = detach_asset(&candidates, id);
        if (asset == NULL) {
            asset = detach_asset(&player->assets, id);
        } else {
            retire_asset(player, detach_asset(&player->assets, id));
        }
        if (asset != NULL) {
            append_asset(&replacement, &replacement_tail, asset);
        }
    }

    retire_asset_list(player, player->assets);
    player->assets = replacement;
    retire_asset_list(player, candidates);
    collect_retired_assets(player);
}

void audio_player_upsert_assets(
    audio_player *player,
    const audio_asset_batch *batch,
    audio_asset_result_fn result,
    void *user_data)
{
    size_t index;

    if (player == NULL || batch == NULL) {
        return;
    }
    for (index = 0; index < batch->sound_count; ++index) {
        char error[256] = {0};
        audio_asset *asset = load_asset(player, &batch->sounds[index], error, sizeof(error));
        if (asset == NULL) {
            if (result != NULL) {
                result(user_data, batch->sounds[index].id, 0, error);
            }
            continue;
        }
        retire_asset(player, detach_asset(&player->assets, asset->id));
        asset->next = player->assets;
        player->assets = asset;
        if (result != NULL) {
            result(user_data, asset->id, 1, "");
        }
    }
    collect_retired_assets(player);
}

void audio_player_set_master_gain(audio_player *player, float gain)
{
    if (player == NULL) {
        return;
    }
    player->master_gain = gain;
    (void)ma_engine_set_volume(&player->engine, player->muted ? 0.0f : gain);
}

void audio_player_set_muted(audio_player *player, int muted)
{
    if (player == NULL) {
        return;
    }
    player->muted = muted != 0;
    (void)ma_engine_set_volume(
        &player->engine,
        player->muted ? 0.0f : player->master_gain);
}

int audio_player_play(
    audio_player *player,
    const audio_play_request *request,
    char *error,
    size_t error_size)
{
    audio_asset *asset;
    audio_voice *voice;
    ma_result operation;

    if (player == NULL || request == NULL) {
        set_error(error, error_size, "invalid play request");
        return 0;
    }
    reclaim_completed_voices(player);
    if (player->muted) {
        return 1;
    }
    asset = find_asset(player->assets, request->id);
    if (asset == NULL) {
        return 1;
    }
    if (!request->retrigger && group_is_active(player, request->group)) {
        return 1;
    }

    voice = select_voice_slot(player);
    voice->group = copy_string(request->group);
    if (voice->group == NULL) {
        set_error(error, error_size, "out of memory");
        return 0;
    }
    operation = ma_sound_init_copy(
        &player->engine,
        &asset->prototype,
        0,
        NULL,
        &voice->sound);
    if (operation != MA_SUCCESS) {
        free(voice->group);
        voice->group = NULL;
        set_error(error, error_size, ma_result_description(operation));
        return 0;
    }

    ma_sound_set_volume(&voice->sound, request->gain);
    ma_sound_set_pitch(&voice->sound, request->playback_rate);
    voice->asset = asset;
    voice->serial = player->next_serial++;
    voice->active = 1;
    asset->voice_refs++;
    operation = ma_sound_start(&voice->sound);
    if (operation != MA_SUCCESS) {
        set_error(error, error_size, ma_result_description(operation));
        release_voice(player, voice);
        return 0;
    }
    return 1;
}

void audio_player_destroy(audio_player *player)
{
    size_t index;

    if (player == NULL) {
        return;
    }
    for (index = 0; index < AUDIO_MAX_VOICES; ++index) {
        release_voice(player, &player->voices[index]);
    }
    while (player->assets != NULL) {
        audio_asset *next = player->assets->next;
        destroy_asset(player->assets);
        player->assets = next;
    }
    while (player->retired_assets != NULL) {
        audio_asset *next = player->retired_assets->next;
        destroy_asset(player->retired_assets);
        player->retired_assets = next;
    }
    ma_engine_uninit(&player->engine);
    free(player);
}
