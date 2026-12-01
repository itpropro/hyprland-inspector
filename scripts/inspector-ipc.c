#define _GNU_SOURCE
#include <dirent.h>
#include <errno.h>
#include <fcntl.h>
#include <poll.h>
#include <signal.h>
#include <stdint.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <sys/socket.h>
#include <sys/stat.h>
#include <sys/un.h>
#include <time.h>
#include <unistd.h>
#include <linux/vm_sockets.h>

static int write_all(int fd, const void *buf, size_t len) {
    const uint8_t *p = (const uint8_t *)buf;
    while (len > 0) {
        ssize_t n = write(fd, p, len);
        if (n < 0) {
            if (errno == EINTR) continue;
            return -1;
        }
        if (n == 0) return -1;
        p += (size_t)n;
        len -= (size_t)n;
    }
    return 0;
}

static int read_all(int fd, void *buf, size_t len) {
    uint8_t *p = (uint8_t *)buf;
    while (len > 0) {
        ssize_t n = read(fd, p, len);
        if (n < 0) {
            if (errno == EINTR) continue;
            return -1;
        }
        if (n == 0) return -1;
        p += (size_t)n;
        len -= (size_t)n;
    }
    return 0;
}

static int connect_vsock(unsigned int port) {
    int fd = socket(AF_VSOCK, SOCK_STREAM | SOCK_CLOEXEC, 0);
    if (fd < 0) return -1;
    struct sockaddr_vm addr;
    memset(&addr, 0, sizeof(addr));
    addr.svm_family = AF_VSOCK;
    addr.svm_cid = VMADDR_CID_HOST;
    addr.svm_port = port;
    if (connect(fd, (struct sockaddr *)&addr, sizeof(addr)) < 0) {
        close(fd);
        return -1;
    }
    return fd;
}

static int connect_unix(const char *path) {
    int fd = socket(AF_UNIX, SOCK_STREAM | SOCK_CLOEXEC, 0);
    if (fd < 0) return -1;
    struct sockaddr_un addr;
    memset(&addr, 0, sizeof(addr));
    addr.sun_family = AF_UNIX;
    if (strlen(path) >= sizeof(addr.sun_path)) {
        close(fd);
        errno = ENAMETOOLONG;
        return -1;
    }
    strcpy(addr.sun_path, path);
    if (connect(fd, (struct sockaddr *)&addr, sizeof(addr)) < 0) {
        close(fd);
        return -1;
    }
    return fd;
}

static void put_u32_le(uint8_t out[4], uint32_t v) {
    out[0] = (uint8_t)(v & 0xff);
    out[1] = (uint8_t)((v >> 8) & 0xff);
    out[2] = (uint8_t)((v >> 16) & 0xff);
    out[3] = (uint8_t)((v >> 24) & 0xff);
}

static uint32_t get_u32_le(const uint8_t in[4]) {
    return (uint32_t)in[0] | ((uint32_t)in[1] << 8) | ((uint32_t)in[2] << 16) | ((uint32_t)in[3] << 24);
}

static int run_events(unsigned int port, const char *fifo_path) {
    unlink(fifo_path);
    if (mkfifo(fifo_path, 0600) < 0) {
        perror("mkfifo");
        return 1;
    }
    int fifo = open(fifo_path, O_RDWR | O_CLOEXEC);
    if (fifo < 0) {
        perror("open fifo");
        return 1;
    }
    int vs = connect_vsock(port);
    if (vs < 0) {
        perror("connect vsock");
        close(fifo);
        return 1;
    }
    struct pollfd pfds[2] = {
        { .fd = fifo, .events = POLLIN },
        { .fd = vs, .events = POLLHUP | POLLERR },
    };
    uint8_t buf[16384];
    for (;;) {
        int r = poll(pfds, 2, -1);
        if (r < 0) {
            if (errno == EINTR) continue;
            break;
        }
        if (pfds[1].revents & (POLLHUP | POLLERR | POLLNVAL)) break;
        if (pfds[0].revents & POLLIN) {
            ssize_t n = read(fifo, buf, sizeof(buf));
            if (n <= 0) break;
            if (write_all(vs, buf, (size_t)n) < 0) break;
        }
    }
    close(vs);
    close(fifo);
    return 0;
}

static int read_small_file(const char *path, char *buf, size_t len) {
    int fd = open(path, O_RDONLY | O_CLOEXEC);
    if (fd < 0) return -1;
    ssize_t n = read(fd, buf, len - 1);
    close(fd);
    if (n <= 0) return -1;
    buf[n] = '\0';
    buf[strcspn(buf, "\r\n")] = '\0';
    return 0;
}

static int run_init(void) {
    (void)mkdir("/run/user", 0755);
    (void)mkdir("/run/user/1000", 0700);
    (void)chown("/run/user/1000", 1000, 1000);
    (void)chmod("/run/user/1000", 0700);

    (void)mkdir("/run/udev", 0755);
    (void)mkdir("/run/udev/data", 0755);
    (void)mkdir("/run/udev/tags", 0755);
    (void)mkdir("/run/udev/tags/seat", 0755);

    DIR *dir = opendir("/sys/class/input");
    if (dir) {
        struct dirent *ent;
        while ((ent = readdir(dir)) != NULL) {
            if (strncmp(ent->d_name, "event", 5) != 0) continue;
            char name_path[256], dev_path[256], name[128], dev[64];
            snprintf(name_path, sizeof(name_path), "/sys/class/input/%s/device/name", ent->d_name);
            snprintf(dev_path, sizeof(dev_path), "/sys/class/input/%s/dev", ent->d_name);
            if (read_small_file(name_path, name, sizeof(name)) != 0) continue;
            if (read_small_file(dev_path, dev, sizeof(dev)) != 0) continue;
            const char *type = NULL;
            if (strcmp(name, "kwinput keyboard") == 0) type = "KEYBOARD";
            else if (strcmp(name, "kwinput mouse") == 0 || strcmp(name, "kwinput tablet") == 0) type = "MOUSE";
            else continue;
            char data_path[256], tag_path[256], body[256];
            snprintf(data_path, sizeof(data_path), "/run/udev/data/c%s", dev);
            snprintf(tag_path, sizeof(tag_path), "/run/udev/tags/seat/c%s", dev);
            int blen = snprintf(body, sizeof(body),
                "I:1\nE:ID_INPUT=1\nE:ID_INPUT_%s=1\nE:ID_SEAT=seat0\nG:seat\nQ:seat\n", type);
            int fd = open(data_path, O_WRONLY | O_CREAT | O_TRUNC | O_CLOEXEC, 0644);
            if (fd >= 0) {
                (void)write_all(fd, body, (size_t)blen);
                close(fd);
            }
            int tfd = open(tag_path, O_WRONLY | O_CREAT | O_TRUNC | O_CLOEXEC, 0644);
            if (tfd >= 0) close(tfd);
        }
        closedir(dir);
    }

    /* Replace any SysV VT-bound seatd with non-VT seatd for user */
    DIR *proc = opendir("/proc");
    if (proc) {
        struct dirent *ent;
        while ((ent = readdir(proc)) != NULL) {
            if (ent->d_name[0] < '1' || ent->d_name[0] > '9') continue;
            char comm_path[128], comm[64];
            snprintf(comm_path, sizeof(comm_path), "/proc/%s/comm", ent->d_name);
            if (read_small_file(comm_path, comm, sizeof(comm)) == 0 && strcmp(comm, "seatd") == 0) {
                (void)kill((pid_t)atoi(ent->d_name), SIGTERM);
            }
        }
        closedir(proc);
    }
    unlink("/run/seatd.sock");

    pid_t pid = fork();
    if (pid < 0) return 1;
    if (pid == 0) {
        (void)setsid();
        int nullfd = open("/dev/null", O_RDWR);
        if (nullfd >= 0) {
            dup2(nullfd, 0);
            dup2(nullfd, 1);
            dup2(nullfd, 2);
            if (nullfd > 2) close(nullfd);
        }
        setenv("SEATD_VTBOUND", "0", 1);
        execl("/usr/sbin/seatd", "seatd", "-u", "user", (char *)NULL);
        _exit(127);
    }

    struct timespec ts = { .tv_sec = 0, .tv_nsec = 2000000L }; /* 2ms */
    struct stat st;
    for (int i = 0; i < 1000; i++) {
        if (stat("/run/seatd.sock", &st) == 0 && S_ISSOCK(st.st_mode)) return 0;
        nanosleep(&ts, NULL);
    }
    fprintf(stderr, "seatd did not create /run/seatd.sock\n");
    return 1;
}

static int find_wayland_socket(const char *xdg, const char *hypr_dir, const char *sig, char *wl, size_t wl_len) {
    char lock_path[512];
    snprintf(lock_path, sizeof(lock_path), "%s/%s/hyprland.lock", hypr_dir, sig);
    FILE *f = fopen(lock_path, "r");
    if (f) {
        char pid_line[64], sock_line[128];
        int ok = fgets(pid_line, sizeof(pid_line), f) && fgets(sock_line, sizeof(sock_line), f);
        fclose(f);
        if (ok) {
            sock_line[strcspn(sock_line, "\r\n")] = '\0';
            if (sock_line[0] != '\0') {
                char wl_path[512];
                snprintf(wl_path, sizeof(wl_path), "%s/%s", xdg, sock_line);
                struct stat st;
                if (stat(wl_path, &st) == 0 && S_ISSOCK(st.st_mode)) {
                    snprintf(wl, wl_len, "%s", sock_line);
                    return 1;
                }
            }
        }
    }
    DIR *dir = opendir(xdg);
    if (!dir) return 0;
    struct dirent *ent;
    int found = 0;
    while ((ent = readdir(dir)) != NULL) {
        if (strncmp(ent->d_name, "wayland-", 8) != 0) continue;
        if (strstr(ent->d_name, ".lock") != NULL) continue;
        char wl_path[512];
        snprintf(wl_path, sizeof(wl_path), "%s/%s", xdg, ent->d_name);
        struct stat st;
        if (stat(wl_path, &st) == 0 && S_ISSOCK(st.st_mode)) {
            snprintf(wl, wl_len, "%s", ent->d_name);
            found = 1;
            break;
        }
    }
    closedir(dir);
    return found;
}

static int find_hyprland(const char *xdg, char *sig, size_t sig_len, char *wl, size_t wl_len, int *s2_out) {
    char hypr_dir[256];
    snprintf(hypr_dir, sizeof(hypr_dir), "%s/hypr", xdg);
    DIR *dir = opendir(hypr_dir);
    if (!dir) return 0;
    struct dirent *ent;
    int found = 0;
    while ((ent = readdir(dir)) != NULL) {
        if (ent->d_name[0] == '.') continue;
        char sock1_path[512], sock2_path[512];
        snprintf(sock1_path, sizeof(sock1_path), "%s/%s/.socket.sock", hypr_dir, ent->d_name);
        snprintf(sock2_path, sizeof(sock2_path), "%s/%s/.socket2.sock", hypr_dir, ent->d_name);
        struct stat st1;
        if (stat(sock1_path, &st1) != 0 || !S_ISSOCK(st1.st_mode)) continue;
        int s2 = connect_unix(sock2_path);
        if (s2 < 0) continue;
        if (!find_wayland_socket(xdg, hypr_dir, ent->d_name, wl, wl_len)) {
            close(s2);
            continue;
        }
        snprintf(sig, sig_len, "%s", ent->d_name);
        *s2_out = s2;
        found = 1;
        break;
    }
    closedir(dir);
    return found;
}

static int hypr_rpc(const char *sock_path, const uint8_t *cmd, uint32_t cmd_len, uint8_t **out_buf, uint32_t *out_len) {
    int fd = connect_unix(sock_path);
    if (fd < 0) return -1;
    if (write_all(fd, cmd, cmd_len) < 0) {
        close(fd);
        return -1;
    }
    size_t cap = 4096, len = 0;
    uint8_t *buf = malloc(cap);
    if (!buf) {
        close(fd);
        return -1;
    }
    for (;;) {
        if (len + 4096 > cap) {
            if (cap >= 4 * 1024 * 1024) break;
            cap *= 2;
            uint8_t *next = realloc(buf, cap);
            if (!next) {
                free(buf);
                close(fd);
                return -1;
            }
            buf = next;
        }
        ssize_t n = read(fd, buf + len, cap - len);
        if (n < 0) {
            if (errno == EINTR) continue;
            free(buf);
            close(fd);
            return -1;
        }
        if (n == 0) break;
        len += (size_t)n;
    }
    close(fd);
    *out_buf = buf;
    *out_len = (uint32_t)len;
    return 0;
}

static int run_hypr(unsigned int port, const char *xdg) {
    int vs = connect_vsock(port);
    if (vs < 0) {
        perror("connect vsock");
        return 1;
    }
    char sig[128], wl[128];
    int s2 = -1;
    struct timespec ts = { .tv_sec = 0, .tv_nsec = 5000000L }; /* 5ms */
    while (!find_hyprland(xdg, sig, sizeof(sig), wl, sizeof(wl), &s2)) {
        struct pollfd p = { .fd = vs, .events = POLLHUP | POLLERR };
        if (poll(&p, 1, 0) > 0 && (p.revents & (POLLHUP | POLLERR | POLLNVAL))) {
            close(vs);
            return 0;
        }
        nanosleep(&ts, NULL);
    }
    char sock1[384];
    snprintf(sock1, sizeof(sock1), "%s/hypr/%s/.socket.sock", xdg, sig);

    char ready[300];
    int ready_len = snprintf(ready, sizeof(ready), "%s\t%s", sig, wl);
    uint8_t hdr[5];
    hdr[0] = 'I';
    put_u32_le(hdr + 1, (uint32_t)ready_len);
    if (write_all(vs, hdr, 5) < 0 || write_all(vs, ready, (size_t)ready_len) < 0) {
        if (s2 >= 0) close(s2);
        close(vs);
        return 1;
    }

    uint8_t ev_buf[8192];
    for (;;) {
        struct pollfd pfds[2] = {
            { .fd = vs, .events = POLLIN },
            { .fd = s2, .events = s2 >= 0 ? POLLIN : 0 },
        };
        int r = poll(pfds, s2 >= 0 ? 2 : 1, -1);
        if (r < 0) {
            if (errno == EINTR) continue;
            break;
        }
        if (s2 >= 0 && (pfds[1].revents & (POLLIN | POLLHUP | POLLERR))) {
            ssize_t n = read(s2, ev_buf, sizeof(ev_buf));
            if (n <= 0) {
                uint8_t x[5] = { 'X', 0, 0, 0, 0 };
                (void)write_all(vs, x, 5);
                break;
            }
            uint8_t eh[5];
            eh[0] = 'E';
            put_u32_le(eh + 1, (uint32_t)n);
            if (write_all(vs, eh, 5) < 0 || write_all(vs, ev_buf, (size_t)n) < 0) break;
        }
        if (pfds[0].revents & (POLLIN | POLLHUP | POLLERR)) {
            uint8_t req_hdr[8];
            if (read_all(vs, req_hdr, 8) < 0) break;
            uint32_t id = get_u32_le(req_hdr);
            uint32_t len = get_u32_le(req_hdr + 4);
            if (len > 2 * 1024 * 1024) break;
            uint8_t *cmd = malloc(len ? len : 1);
            if (!cmd) break;
            if (len > 0 && read_all(vs, cmd, len) < 0) {
                free(cmd);
                break;
            }
            uint8_t *reply = NULL;
            uint32_t reply_len = 0;
            int ok = hypr_rpc(sock1, cmd, len, &reply, &reply_len) == 0;
            free(cmd);
            uint8_t rh[9];
            rh[0] = ok ? 'R' : 'F';
            put_u32_le(rh + 1, id);
            put_u32_le(rh + 5, ok ? reply_len : 0);
            int werr = write_all(vs, rh, 9) < 0 || (ok && reply_len > 0 && write_all(vs, reply, reply_len) < 0);
            free(reply);
            if (werr) break;
        }
    }
    if (s2 >= 0) close(s2);
    close(vs);
    return 0;
}

int main(int argc, char **argv) {
    signal(SIGPIPE, SIG_IGN);
    if (argc >= 2 && strcmp(argv[1], "init") == 0) return run_init();
    if (argc < 4) return 2;
    unsigned int port = (unsigned int)strtoul(argv[2], NULL, 10);
    if (strcmp(argv[1], "events") == 0) return run_events(port, argv[3]);
    if (strcmp(argv[1], "hypr") == 0) return run_hypr(port, argv[3]);
    return 2;
}
