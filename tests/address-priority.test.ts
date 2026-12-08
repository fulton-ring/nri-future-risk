import assert from "node:assert/strict";
import { test } from "node:test";
import { searchPlaces } from "../src/clients/geocoding";

test("4318 Eastwood Avenue uses Census without waiting for suggestions", async (t) => {
  const callbacks: Record<string, (payload: unknown) => void> = {};
  Object.defineProperty(globalThis, "window", { configurable: true, value: callbacks });
  t.after(() => {
    Reflect.deleteProperty(globalThis, "window");
    Reflect.deleteProperty(globalThis, "document");
  });
  Object.defineProperty(globalThis, "document", { configurable: true, value: {
    createElement: () => ({ src: "", remove() {} }),
    head: {
      appendChild(script: { src: string }) {
        const url = new URL(script.src);
        const address = url.searchParams.get("address");
        const wisconsin = address === "W156N8480 Pilgrim Rd Menomonee Falls WI";
        assert.ok(wisconsin || address === "4318 Eastwood ave gurnee il");
        queueMicrotask(() => callbacks[url.searchParams.get("callback")!]({
          result: { addressMatches: [{
            matchedAddress: wisconsin
              ? "W156N8480 PILGRIM RD, MENOMONEE FALLS, WI, 53051"
              : "4318 EASTWOOD AVE, GURNEE, IL, 60031",
            coordinates: wisconsin
              ? { x: -88.103611583747, y: 43.171824729389 }
              : { x: -87.911100537267, y: 42.347397316701 },
          }] },
        }));
      },
    },
  } });
  const fetch = t.mock.method(globalThis, "fetch", async () => {
    throw new Error("Suggestions must not run before an exact address lookup");
  });
  const results = await searchPlaces("4318 Eastwood ave gurnee il");
  assert.equal(results[0]?.label, "4318 EASTWOOD AVE");
  assert.equal(results[0]?.source, "Census");
  assert.deepEqual(results[0]?.coordinates, [-87.911100537267, 42.347397316701]);
  const wisconsin = await searchPlaces("W156N8480 Pilgrim Rd Menomonee Falls WI");
  assert.equal(wisconsin[0]?.label, "W156N8480 PILGRIM RD");
  assert.deepEqual(wisconsin[0]?.coordinates, [-88.103611583747, 43.171824729389]);
  assert.equal(fetch.mock.callCount(), 0);
});
