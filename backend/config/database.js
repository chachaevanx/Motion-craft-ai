
const { Pool } = require("pg");

if (!process.env.DATABASE_URL) {
    throw new Error(
        "DATABASE_URL is missing. Configure it in your Render environment variables."
    );
}

const pool = new Pool({
    connectionString: process.env.DATABASE_URL,

    ssl: {
        rejectUnauthorized: false
    },

    max: 5,
    idleTimeoutMillis: 30000,
    connectionTimeoutMillis: 10000,
    statement_timeout: 15000
});

pool.on("connect", () => {
    console.log("MotionCraft AI database connection established.");
});

pool.on("error", (error) => {
    console.error(
        "Unexpected PostgreSQL connection error:",
        error.message
    );
});

async function testDatabaseConnection() {
    const result = await pool.query(`
        SELECT
            NOW() AS server_time,
            current_database() AS database_name
    `);

    return {
        connected: true,
        server_time: result.rows[0].server_time,
        database_name: result.rows[0].database_name
    };
}

async function closeDatabaseConnection() {
    await pool.end();
    console.log("Database connection closed.");
}

module.exports = {
    pool,
    testDatabaseConnection,
    closeDatabaseConnection
};
