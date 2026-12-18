declare module 'pg' {
  export interface QueryResult<R = Record<string, unknown>> { rows: R[]; rowCount: number | null; }
  export interface PoolClient {
    query<R = Record<string, unknown>>(sql: string, params?: unknown[]): Promise<QueryResult<R>>;
    release(): void;
  }
  export class Pool {
    constructor(options: Record<string, unknown>);
    connect(): Promise<PoolClient>;
    query<R = Record<string, unknown>>(sql: string, params?: unknown[]): Promise<QueryResult<R>>;
    end(): Promise<void>;
    on(event: 'error', listener: (error: Error) => void): this;
  }
}