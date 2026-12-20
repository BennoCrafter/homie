// launchd starts this, it starts `homie serve` and stays its parent. macOS checks privacy permissions (Full Disk
// Access) against the launchd job's own program, so they are granted to this file once instead of to uv's versioned
// binary, and survive uv, Python and homie upgrades.
#include <signal.h>
#include <spawn.h>
#include <sys/wait.h>

extern char **environ;
static pid_t child;

static void pass(int sig) {
    if (child > 0) kill(child, sig);
}

int main(int argc, char **argv) {
    if (argc < 2) return 64;
    signal(SIGTERM, pass);
    signal(SIGINT, pass);
    signal(SIGHUP, pass);
    if (posix_spawnp(&child, argv[1], NULL, NULL, argv + 1, environ) != 0) return 127;
    int status;
    while (waitpid(child, &status, 0) < 0) {}  // interrupted while passing a signal on: wait again
    return WIFEXITED(status) ? WEXITSTATUS(status) : 128 + WTERMSIG(status);
}
