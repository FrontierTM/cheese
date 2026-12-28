export interface Deferred {
  promise: Promise<void>;
  resolve: () => void;
}

/** Small promise-with-resolvers helper for one-shot lifecycle signals. */
export function createDeferred(): Deferred {
  let resolve: () => void = () => undefined;
  const promise = new Promise<void>((done) => {
    resolve = () => done();
  });
  return { promise, resolve };
}
