/*
 * The run lock of scripts/openwiki-ingest.ts, compiled at run time by bun:ffi's `cc`. errno is read
 * in the same native call as flock(2), so nothing can clobber it in between. No system header is
 * included: the lock must build on a host without libc development files.
 */
int flock(int fd, int operation);
#ifdef __APPLE__
int *__error(void);
#define LOCK_ERRNO (*__error())
#define LOCK_EWOULDBLOCK 35
#else
int *__errno_location(void); /* glibc and musl */
#define LOCK_ERRNO (*__errno_location())
#define LOCK_EWOULDBLOCK 11
#endif
#define LOCK_EX 2
#define LOCK_NB 4

/* 0: locked; -1: another open file holds the lock; otherwise the errno flock failed with. */
int try_lock(int fd) {
	if (flock(fd, LOCK_EX | LOCK_NB) == 0) return 0;
	int err = LOCK_ERRNO;
	return err == LOCK_EWOULDBLOCK ? -1 : err;
}
