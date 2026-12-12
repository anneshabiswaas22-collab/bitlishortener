import { Pool } from "pg";

let pool: Pool | undefined;

// One small pool per Node process. Never infer a URL from the MySQL datasource
// or PG* defaults, and never retry a failed write using a different provider.
export function database() {
  if (!pool) {
    const url = process.env.ANALYTICS_DATABASE_URL;
    if (!url || !/^postgres(ql)?:\/\//.test(url)) {
      throw new Error(
        "Configure ANALYTICS_DATABASE_URL for Postgres analytics",
      );
    }
    pool = new Pool({
      connectionString: url,
      max: 5,
      connectionTimeoutMillis: 5000,
      idleTimeoutMillis: 15000,
      statement_timeout: 30000,
      options: "-c timezone=UTC",
      allowExitOnIdle: true,
    });
    pool.on("error", (error) =>
      console.error("Analytics connection failed", error.message),
    );
  }
  return pool;
}

// Only application-owned SQL fragments are composed. Bind every filter value,
// including arrays, time zones, metadata paths and pagination parameters.
export class Query {
  private values: unknown[] = [];

  bind(value: unknown) {
    this.values.push(value);
    return "$" + this.values.length;
  }

  async rows(sql: string) {
    const result = await database().query(sql, this.values);
    return result.rows;
  }
}
