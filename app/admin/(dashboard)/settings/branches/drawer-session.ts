/**
 * Which opening of the branch drawer an async result belongs to. An upload
 * started in one opening can finish after staff discarded it and opened
 * another branch; without this its image would land in that other branch's
 * form — and saving it would delete that branch's real banner as unused.
 */
export function createDrawerSession() {
  let current = 0;
  return {
    /** Call when the drawer opens; returns this opening's id. */
    open: () => ++current,
    /** Runs `update` only if `session` is still the open drawer. */
    guard: (session: number, update: () => void) => {
      if (session === current) update();
    },
  };
}
