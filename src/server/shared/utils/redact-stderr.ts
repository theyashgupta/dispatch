/** Keep credentials and local paths out of both notices and service logs. */
export function redactStderr(text: string, home: string): string {
  const local = home.length > 1 ? text.replaceAll(home, "~") : text;
  return local
    .replace(/[\w.!#$%&'*+/=?^_`{|}~-]+@[\w.-]*[\w-]/g, "<email>")
    .replace(/\bBearer[ \t]+[\w.+/~=-]+|\bsk-[\w.-]+/gi, "<token>")
    .replace(/[\w+-]+(?:\.[\w+-]+)*={0,2}/g, (run) =>
      run.length >= 24 ? "<token>" : run,
    );
}
