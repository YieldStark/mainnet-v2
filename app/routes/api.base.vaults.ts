import { data } from "react-router";
import { getBaseYields } from "~/lib/base/yields";

export async function loader() {
  try {
    return data({ vaults: await getBaseYields() });
  } catch (error) {
    console.error("Base yields unavailable:", error);
    return data({ error: "Yield data unavailable" }, { status: 502 });
  }
}
