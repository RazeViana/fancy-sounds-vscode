#ifndef FANCY_AUDIO_PLAYER_H
#define FANCY_AUDIO_PLAYER_H

#include "protocol.h"

#include <stddef.h>

#define AUDIO_MAX_VOICES 64

typedef struct audio_player audio_player;
typedef void (*audio_asset_result_fn)(
    void *user_data,
    const char *id,
    int loaded,
    const char *message);

audio_player *audio_player_create(char *error, size_t error_size);
void audio_player_replace_assets(
    audio_player *player,
    const audio_asset_batch *batch,
    audio_asset_result_fn result,
    void *user_data);
void audio_player_upsert_assets(
    audio_player *player,
    const audio_asset_batch *batch,
    audio_asset_result_fn result,
    void *user_data);
void audio_player_set_master_gain(audio_player *player, float gain);
void audio_player_set_muted(audio_player *player, int muted);
int audio_player_play(
    audio_player *player,
    const audio_play_request *request,
    char *error,
    size_t error_size);
void audio_player_destroy(audio_player *player);

#endif
