#if defined(_MSC_VER)
#pragma warning(push)
#pragma warning(disable : 4244)
#endif
#define MINIAUDIO_IMPLEMENTATION
#include "../vendor/miniaudio/miniaudio.h"
#if defined(_MSC_VER)
#pragma warning(pop)
#endif
#include "../vendor/cjson/cJSON.h"

#include <stdio.h>
#include <string.h>

int main(void)
{
    ma_engine engine;

    if (ma_engine_init(NULL, &engine) != MA_SUCCESS) {
        fputs("{\"type\":\"error\",\"fatal\":true,\"message\":\"audio device initialization failed\"}\n", stdout);
        fflush(stdout);
        return 1;
    }

    fputs("{\"type\":\"ready\",\"protocol\":1}\n", stdout);
    fflush(stdout);

    {
        char line[1024];

        while (fgets(line, sizeof(line), stdin) != NULL) {
            cJSON *root = cJSON_Parse(line);
            const cJSON *type = root == NULL
                ? NULL
                : cJSON_GetObjectItemCaseSensitive(root, "type");
            const int stopping = cJSON_IsString(type)
                && strcmp(type->valuestring, "stop") == 0;

            cJSON_Delete(root);
            if (stopping) {
                break;
            }
        }
    }

    ma_engine_uninit(&engine);
    return 0;
}
