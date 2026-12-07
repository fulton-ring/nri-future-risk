import assert from "node:assert/strict";
import { test } from "node:test";
import { searchPlaces } from "../src/clients/geocoding";

test("4318 Eastwood Avenue uses Census without waiting for Photon", async (t) => {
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
        assert.equal(url.searchParams.get("address"), "4318 Eastwood ave gurnee il");
        queueMicrotask(() => callbacks[url.searchParams.get("callback")!]({
          result: { addressMatches: [{
            matchedAddress: "4318 EASTWOOD AVE, GURNEE, IL, 60031",
            coordinates: { x: -87.911100537267, y: 42.347397316701 },
          }] },
        }));
      },
    },
  } });
  const fetch = t.mock.method(globalThis, "fetch", async () => {
    throw new Error("Photon must not run before an exact address lookup");
  });
  const results = await searchPlaces("4318 Eastwood ave gurnee il");
  assert.equal(results[0]?.label, "4318 EASTWOOD AVE");
  assert.equal(results[0]?.source, "Census");
  assert.deepEqual(results[0]?.coordinates, [-87.911100537267, 42.347397316701]);
  assert.equal(fetch.mock.callCount(), 0);
});
