import postgres from 'postgres';

// Retain the existing parameterized SQL and keep transactions on one connection.
export function workerPool(uri, driver = postgres) {
  const sql = driver(uri, {
    ssl: true, max: 2, prepare: false, fetch_types: false,
    connect_timeout: 7, onnotice: false
  });
  const adapter = connection => ({
    async query(statement, parameters = []) {
      const rows = await connection.unsafe(statement, parameters);
      return { rows, rowCount: rows.count };
    }
  });
  return {
    ...adapter(sql),
    async connect() {
      const connection = await sql.reserve();
      return { ...adapter(connection), release: () => connection.release() };
    },
    end: () => sql.end({ timeout: 2 })
  };
}
