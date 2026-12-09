/**
 * Stands in for a `T` that is not built: reading any property of it throws `why`. The OpenAPI
 * document registers the routes with such a container, and a queue made to enqueue only gives its
 * tasks such dependencies.
 */
export function unbuilt<T extends object>(why: string): T {
  return new Proxy({} as T, {
    get(_target, key) {
      throw new Error(`${why} (read \`${String(key)}\`)`);
    },
  });
}
