// What a typed address loads, as a browser's address bar would: the web over https, this computer and
// the local network (a dev server, which has no certificate) over http.
import { describe, expect, it } from "vitest";
import { loadable } from "../src/agent/browser-tool.js";

describe("addresses", () => {
  it("loads the web over https and this computer over http", () => {
    expect(loadable("example.com")).toBe("https://example.com");
    expect(loadable("example.com/a?b=1")).toBe("https://example.com/a?b=1");
    expect(loadable("localhost:3000")).toBe("http://localhost:3000");
    expect(loadable("localhost")).toBe("http://localhost");
    expect(loadable("app.localhost:5173/x")).toBe("http://app.localhost:5173/x");
    expect(loadable("127.0.0.1:8080/two")).toBe("http://127.0.0.1:8080/two");
    expect(loadable("192.168.1.20")).toBe("http://192.168.1.20");
    expect(loadable("my-mac.local:3000")).toBe("http://my-mac.local:3000");
    expect(loadable("[::1]:3000")).toBe("http://[::1]:3000");
  });

  it("keeps an address that says how to load it", () => {
    expect(loadable("http://example.com")).toBe("http://example.com");
    expect(loadable("https://localhost:3000")).toBe("https://localhost:3000");
    expect(loadable("file:///tmp/a.html")).toBe("file:///tmp/a.html");
    expect(loadable("about:blank")).toBe("about:blank");
    expect(loadable("data:text/html,hi")).toBe("data:text/html,hi");
  });
});
