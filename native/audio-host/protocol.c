#include "protocol.h"

#include "../vendor/cjson/cJSON.h"

#include <math.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>

#define AUDIO_MAX_ASSETS_PER_BATCH 256U
#define AUDIO_MAX_SAFE_GENERATION 9007199254740991.0

static void set_error(char *error, size_t error_size, const char *message)
{
    if (error == NULL || error_size == 0) {
        return;
    }
    (void)snprintf(error, error_size, "%s", message);
}

static char *copy_string(const char *value)
{
    size_t size;
    char *copy;

    if (value == NULL) {
        return NULL;
    }
    size = strlen(value) + 1;
    copy = (char *)malloc(size);
    if (copy != NULL) {
        memcpy(copy, value, size);
    }
    return copy;
}

static const cJSON *object_item(const cJSON *object, const char *name)
{
    return cJSON_GetObjectItemCaseSensitive(object, name);
}

static int read_nonempty_string(
    const cJSON *object,
    const char *name,
    char **out,
    char *error,
    size_t error_size)
{
    const cJSON *item = object_item(object, name);

    if (!cJSON_IsString(item) || item->valuestring == NULL || item->valuestring[0] == '\0') {
        set_error(error, error_size, "required string is missing or empty");
        return 0;
    }
    *out = copy_string(item->valuestring);
    if (*out == NULL) {
        set_error(error, error_size, "out of memory");
        return 0;
    }
    return 1;
}

static int read_number(
    const cJSON *object,
    const char *name,
    double minimum,
    double maximum,
    float *out,
    char *error,
    size_t error_size)
{
    const cJSON *item = object_item(object, name);
    double value;

    if (!cJSON_IsNumber(item) || !isfinite(item->valuedouble)) {
        set_error(error, error_size, "required finite number is missing");
        return 0;
    }
    value = item->valuedouble;
    if (value < minimum) {
        value = minimum;
    } else if (value > maximum) {
        value = maximum;
    }
    *out = (float)value;
    return 1;
}

static int parse_asset_batch(
    const cJSON *root,
    audio_asset_batch *batch,
    char *error,
    size_t error_size)
{
    const cJSON *generation = object_item(root, "generation");
    const cJSON *sounds = object_item(root, "sounds");
    int sound_count;
    int index;

    if (!cJSON_IsNumber(generation)
        || !isfinite(generation->valuedouble)
        || generation->valuedouble < 1.0
        || generation->valuedouble > AUDIO_MAX_SAFE_GENERATION
        || floor(generation->valuedouble) != generation->valuedouble) {
        set_error(error, error_size, "generation must be a positive safe integer");
        return 0;
    }
    if (!cJSON_IsArray(sounds)) {
        set_error(error, error_size, "sounds must be an array");
        return 0;
    }
    sound_count = cJSON_GetArraySize(sounds);
    if (sound_count < 0 || (unsigned int)sound_count > AUDIO_MAX_ASSETS_PER_BATCH) {
        set_error(error, error_size, "sound batch exceeds 256 assets");
        return 0;
    }

    batch->generation = (unsigned long long)generation->valuedouble;
    batch->sound_count = (size_t)sound_count;
    if (sound_count == 0) {
        return 1;
    }
    batch->sounds = (audio_asset_input *)calloc((size_t)sound_count, sizeof(*batch->sounds));
    if (batch->sounds == NULL) {
        set_error(error, error_size, "out of memory");
        return 0;
    }

    for (index = 0; index < sound_count; ++index) {
        const cJSON *sound = cJSON_GetArrayItem(sounds, index);
        int previous;

        if (!cJSON_IsObject(sound)
            || !read_nonempty_string(sound, "id", &batch->sounds[index].id, error, error_size)
            || !read_nonempty_string(sound, "path", &batch->sounds[index].path, error, error_size)) {
            return 0;
        }
        for (previous = 0; previous < index; ++previous) {
            if (strcmp(batch->sounds[previous].id, batch->sounds[index].id) == 0) {
                set_error(error, error_size, "sound ids must be unique within a batch");
                return 0;
            }
        }
    }
    return 1;
}

static int parse_play(
    const cJSON *root,
    audio_play_request *play,
    char *error,
    size_t error_size)
{
    const cJSON *retrigger = object_item(root, "retrigger");

    if (!read_nonempty_string(root, "id", &play->id, error, error_size)
        || !read_nonempty_string(root, "group", &play->group, error, error_size)
        || !read_number(root, "gain", 0.0, 4.0, &play->gain, error, error_size)
        || !read_number(root, "playbackRate", 0.25, 4.0, &play->playback_rate, error, error_size)) {
        return 0;
    }
    if (!cJSON_IsBool(retrigger)) {
        set_error(error, error_size, "retrigger must be boolean");
        return 0;
    }
    play->retrigger = cJSON_IsTrue(retrigger) ? 1 : 0;
    return 1;
}

int protocol_parse_command(
    const char *line,
    audio_command *out,
    char *error,
    size_t error_size)
{
    cJSON *root;
    const cJSON *type;
    int valid = 0;

    if (line == NULL || out == NULL) {
        set_error(error, error_size, "invalid parser arguments");
        return 0;
    }
    memset(out, 0, sizeof(*out));
    root = cJSON_ParseWithOpts(line, NULL, 1);
    if (!cJSON_IsObject(root)) {
        set_error(error, error_size, "invalid JSON object");
        cJSON_Delete(root);
        return 0;
    }
    type = object_item(root, "type");
    if (!cJSON_IsString(type) || type->valuestring == NULL) {
        set_error(error, error_size, "command type is missing");
        cJSON_Delete(root);
        return 0;
    }

    if (strcmp(type->valuestring, "loadAssets") == 0) {
        out->kind = AUDIO_COMMAND_LOAD_ASSETS;
        valid = parse_asset_batch(root, &out->value.assets, error, error_size);
    } else if (strcmp(type->valuestring, "upsertAssets") == 0) {
        out->kind = AUDIO_COMMAND_UPSERT_ASSETS;
        valid = parse_asset_batch(root, &out->value.assets, error, error_size);
    } else if (strcmp(type->valuestring, "setMasterGain") == 0) {
        out->kind = AUDIO_COMMAND_SET_MASTER_GAIN;
        valid = read_number(root, "gain", 0.0, 1.0, &out->value.master_gain, error, error_size);
    } else if (strcmp(type->valuestring, "setMuted") == 0) {
        const cJSON *muted = object_item(root, "muted");
        out->kind = AUDIO_COMMAND_SET_MUTED;
        if (cJSON_IsBool(muted)) {
            out->value.muted = cJSON_IsTrue(muted) ? 1 : 0;
            valid = 1;
        } else {
            set_error(error, error_size, "muted must be boolean");
        }
    } else if (strcmp(type->valuestring, "play") == 0) {
        out->kind = AUDIO_COMMAND_PLAY;
        valid = parse_play(root, &out->value.play, error, error_size);
    } else if (strcmp(type->valuestring, "stop") == 0) {
        out->kind = AUDIO_COMMAND_STOP;
        valid = 1;
    } else {
        set_error(error, error_size, "unknown command type");
    }

    cJSON_Delete(root);
    if (!valid) {
        protocol_free_command(out);
    }
    return valid;
}

void protocol_free_command(audio_command *command)
{
    size_t index;

    if (command == NULL) {
        return;
    }
    if (command->kind == AUDIO_COMMAND_LOAD_ASSETS
        || command->kind == AUDIO_COMMAND_UPSERT_ASSETS) {
        for (index = 0; index < command->value.assets.sound_count; ++index) {
            free(command->value.assets.sounds[index].id);
            free(command->value.assets.sounds[index].path);
        }
        free(command->value.assets.sounds);
    } else if (command->kind == AUDIO_COMMAND_PLAY) {
        free(command->value.play.id);
        free(command->value.play.group);
    }
    memset(command, 0, sizeof(*command));
}

static void write_json(cJSON *root)
{
    char *encoded;

    if (root == NULL) {
        fputs("{\"type\":\"error\",\"fatal\":true,\"message\":\"out of memory\"}\n", stdout);
        fflush(stdout);
        return;
    }
    encoded = cJSON_PrintUnformatted(root);
    if (encoded == NULL) {
        fputs("{\"type\":\"error\",\"fatal\":true,\"message\":\"out of memory\"}\n", stdout);
    } else {
        fputs(encoded, stdout);
        fputc('\n', stdout);
        free(encoded);
    }
    fflush(stdout);
    cJSON_Delete(root);
}

void protocol_write_ready(void)
{
    cJSON *root = cJSON_CreateObject();

    if (root != NULL) {
        cJSON_AddStringToObject(root, "type", "ready");
        cJSON_AddNumberToObject(root, "protocol", 1);
    }
    write_json(root);
}

void protocol_write_assets_ready(
    unsigned long long generation,
    const char *const *loaded,
    size_t loaded_count,
    const char *const *failed_ids,
    const char *const *failed_messages,
    size_t failed_count)
{
    cJSON *root = cJSON_CreateObject();
    cJSON *loaded_json = cJSON_CreateArray();
    cJSON *failed_json = cJSON_CreateArray();
    size_t index;

    if (root == NULL || loaded_json == NULL || failed_json == NULL) {
        cJSON_Delete(root);
        cJSON_Delete(loaded_json);
        cJSON_Delete(failed_json);
        write_json(NULL);
        return;
    }
    cJSON_AddStringToObject(root, "type", "assetsReady");
    cJSON_AddNumberToObject(root, "generation", (double)generation);
    cJSON_AddItemToObject(root, "loaded", loaded_json);
    cJSON_AddItemToObject(root, "failed", failed_json);

    for (index = 0; index < loaded_count; ++index) {
        cJSON_AddItemToArray(loaded_json, cJSON_CreateString(loaded[index]));
    }
    for (index = 0; index < failed_count; ++index) {
        cJSON *failure = cJSON_CreateObject();
        if (failure == NULL) {
            continue;
        }
        cJSON_AddStringToObject(failure, "id", failed_ids[index]);
        cJSON_AddStringToObject(failure, "message", failed_messages[index]);
        cJSON_AddItemToArray(failed_json, failure);
    }
    write_json(root);
}

void protocol_write_error(int fatal, const char *message)
{
    cJSON *root = cJSON_CreateObject();

    if (root != NULL) {
        cJSON_AddStringToObject(root, "type", "error");
        cJSON_AddBoolToObject(root, "fatal", fatal != 0);
        cJSON_AddStringToObject(root, "message", message == NULL ? "unknown error" : message);
    }
    write_json(root);
}
