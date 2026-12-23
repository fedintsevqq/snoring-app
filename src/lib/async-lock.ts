export function createAsyncLock(
  acquire: () => Promise<unknown>,
  release: () => Promise<unknown>,
) {
  let active = false;
  let wanted = false;
  let transition: Promise<void> = Promise.resolve();

  return {
    setWanted(next: boolean): Promise<void> {
      wanted = next;
      transition = transition
        .catch(() => undefined)
        .then(async () => {
          while (active !== wanted) {
            if (wanted) {
              await acquire();
              active = true;
            } else {
              await release();
              active = false;
            }
          }
        });
      return transition;
    },
  };
}
