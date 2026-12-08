import { data } from "react-router";
import { query } from "~/lib/db";

// Public health check for the deploy and the daily keep-alive: it must read the
// database, and must say nothing about what is in it.
export async function loader() {
  try {
    await query(`SELECT 1 FROM app_db.swaps LIMIT 1`);
    return data({ success: true });
  } catch (error) {
    console.error("Database test error:", error);
    return data({ success: false }, { status: 500 });
  }
}
