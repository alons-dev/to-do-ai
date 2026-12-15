// The few Node APIs the stdio entry uses (the project's types are the Workers ones).
declare module 'node:sqlite' {
  export class DatabaseSync {
    constructor(path: string);
    exec(sql: string): void;
    prepare(sql: string): {
      all(...params: unknown[]): unknown[];
      run(...params: unknown[]): { changes: number | bigint };
    };
  }
}
declare const process: { env: Record<string, string | undefined> };
