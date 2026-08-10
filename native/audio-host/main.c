#if defined(_MSC_VER)
#pragma warning(push)
#pragma warning(disable : 4244)
#endif
#define MINIAUDIO_IMPLEMENTATION
#include "../vendor/miniaudio/miniaudio.h"
#if defined(_MSC_VER)
#pragma warning(pop)
#endif

#include "player.h"
#include "protocol.h"

#include <stdio.h>
#include <stdlib.h>
#include <string.h>

#define AUDIO_MAX_LINE_BYTES (8U * 1024U * 1024U)

typedef struct {
    const char **loaded;
    const char **failed_ids;
    char **failed_messages;
    size_t loaded_count;
    size_t failed_count;
    size_t capacity;
} asset_results;

static char *copy_string(const char *value)
{
    const size_t size = strlen(value) + 1;
    char *copy = (char *)malloc(size);

    if (copy != NULL) {
        memcpy(copy, value, size);
    }
    return copy;
}

static int read_line(char **line, size_t *capacity)
{
    size_t length = 0;
    int character;

    if (*line == NULL) {
        *capacity = 4096;
        *line = (char *)malloc(*capacity);
        if (*line == NULL) {
            return -1;
        }
    }
    while ((character = fgetc(stdin)) != EOF) {
        if (character == '\n') {
            break;
        }
        if (length + 1 >= AUDIO_MAX_LINE_BYTES) {
            while (character != '\n' && character != EOF) {
                character = fgetc(stdin);
            }
            (*line)[0] = '\0';
            return -2;
        }
        if (length + 1 >= *capacity) {
            size_t next_capacity = *capacity * 2;
            char *resized;

            if (next_capacity > AUDIO_MAX_LINE_BYTES) {
                next_capacity = AUDIO_MAX_LINE_BYTES;
            }
            resized = (char *)realloc(*line, next_capacity);
            if (resized == NULL) {
                return -1;
            }
            *line = resized;
            *capacity = next_capacity;
        }
        if (character != '\r') {
            (*line)[length++] = (char)character;
        }
    }
    (*line)[length] = '\0';
    if (character == EOF && length == 0) {
        return 0;
    }
    return 1;
}

static void record_asset_result(
    void *user_data,
    const char *id,
    int loaded,
    const char *message)
{
    asset_results *results = (asset_results *)user_data;

    if (results == NULL) {
        return;
    }
    if (loaded) {
        if (results->loaded_count < results->capacity) {
            results->loaded[results->loaded_count++] = id;
        }
    } else if (results->failed_count < results->capacity) {
        char *message_copy = copy_string(message == NULL ? "unknown decoder error" : message);
        if (message_copy == NULL) {
            message_copy = copy_string("out of memory");
        }
        results->failed_ids[results->failed_count] = id;
        results->failed_messages[results->failed_count] = message_copy;
        results->failed_count++;
    }
}

static void handle_asset_command(
    audio_player *player,
    const audio_asset_batch *batch,
    int replace_all)
{
    asset_results results;

    memset(&results, 0, sizeof(results));
    results.capacity = batch->sound_count;
    if (results.capacity > 0) {
        results.loaded = (const char **)calloc(results.capacity, sizeof(*results.loaded));
        results.failed_ids = (const char **)calloc(results.capacity, sizeof(*results.failed_ids));
        results.failed_messages = (char **)calloc(results.capacity, sizeof(*results.failed_messages));
        if (results.loaded == NULL || results.failed_ids == NULL || results.failed_messages == NULL) {
            protocol_write_assets_ready(batch->generation, NULL, 0, NULL, NULL, 0);
            protocol_write_error(0, "out of memory while recording asset results");
            free(results.loaded);
            free(results.failed_ids);
            free(results.failed_messages);
            return;
        }
    }

    if (replace_all) {
        audio_player_replace_assets(player, batch, record_asset_result, &results);
    } else {
        audio_player_upsert_assets(player, batch, record_asset_result, &results);
    }
    protocol_write_assets_ready(
        batch->generation,
        results.loaded,
        results.loaded_count,
        results.failed_ids,
        (const char *const *)results.failed_messages,
        results.failed_count);
    {
        size_t index;
        for (index = 0; index < results.failed_count; ++index) {
            free(results.failed_messages[index]);
        }
    }
    free(results.loaded);
    free(results.failed_ids);
    free(results.failed_messages);
}

int main(void)
{
    char player_error[256] = {0};
    audio_player *player = audio_player_create(player_error, sizeof(player_error));
    char *line = NULL;
    size_t line_capacity = 0;
    int should_stop = 0;

    if (player == NULL) {
        protocol_write_error(1, player_error[0] == '\0'
            ? "audio device initialization failed"
            : player_error);
        return 1;
    }
    protocol_write_ready();

    while (!should_stop) {
        const int read_result = read_line(&line, &line_capacity);
        audio_command command;
        char parse_error[256] = {0};

        if (read_result == 0) {
            break;
        }
        if (read_result == -1) {
            protocol_write_error(1, "out of memory while reading protocol input");
            break;
        }
        if (read_result == -2) {
            protocol_write_error(0, "protocol line exceeds 8 MiB");
            continue;
        }
        if (line[0] == '\0') {
            continue;
        }
        if (!protocol_parse_command(line, &command, parse_error, sizeof(parse_error))) {
            protocol_write_error(0, parse_error);
            continue;
        }

        switch (command.kind) {
            case AUDIO_COMMAND_LOAD_ASSETS:
                handle_asset_command(player, &command.value.assets, 1);
                break;
            case AUDIO_COMMAND_UPSERT_ASSETS:
                handle_asset_command(player, &command.value.assets, 0);
                break;
            case AUDIO_COMMAND_SET_MASTER_GAIN:
                audio_player_set_master_gain(player, command.value.master_gain);
                break;
            case AUDIO_COMMAND_SET_MUTED:
                audio_player_set_muted(player, command.value.muted);
                break;
            case AUDIO_COMMAND_PLAY: {
                char play_error[256] = {0};
                if (!audio_player_play(player, &command.value.play, play_error, sizeof(play_error))) {
                    protocol_write_error(0, play_error);
                }
                break;
            }
            case AUDIO_COMMAND_STOP:
                should_stop = 1;
                break;
        }
        protocol_free_command(&command);
    }

    free(line);
    audio_player_destroy(player);
    return 0;
}
