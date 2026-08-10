#ifndef FANCY_AUDIO_PROTOCOL_H
#define FANCY_AUDIO_PROTOCOL_H

#include <stddef.h>

typedef struct {
    char *id;
    char *path;
} audio_asset_input;

typedef struct {
    unsigned long long generation;
    audio_asset_input *sounds;
    size_t sound_count;
} audio_asset_batch;

typedef struct {
    char *id;
    char *group;
    float gain;
    float playback_rate;
    int retrigger;
} audio_play_request;

typedef enum {
    AUDIO_COMMAND_LOAD_ASSETS,
    AUDIO_COMMAND_UPSERT_ASSETS,
    AUDIO_COMMAND_SET_MASTER_GAIN,
    AUDIO_COMMAND_SET_MUTED,
    AUDIO_COMMAND_PLAY,
    AUDIO_COMMAND_STOP
} audio_command_kind;

typedef struct {
    audio_command_kind kind;
    union {
        audio_asset_batch assets;
        audio_play_request play;
        float master_gain;
        int muted;
    } value;
} audio_command;

int protocol_parse_command(
    const char *line,
    audio_command *out,
    char *error,
    size_t error_size);
void protocol_free_command(audio_command *command);

void protocol_write_ready(void);
void protocol_write_assets_ready(
    unsigned long long generation,
    const char *const *loaded,
    size_t loaded_count,
    const char *const *failed_ids,
    const char *const *failed_messages,
    size_t failed_count);
void protocol_write_error(int fatal, const char *message);

#endif
