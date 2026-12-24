import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import https from "node:https";
import net from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { type CameraErrorReason, type CameraLogin, CameraUrlSchema, cameraUrlProblem } from "@rhizel/shared";
import sharp from "sharp";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { homeNet, isHomeAddress } from "../src/cameras/address.js";
import { answerChallenge, parseChallenges } from "../src/cameras/auth.js";
import { CameraError } from "../src/cameras/error.js";
import { fetchBytes } from "../src/cameras/fetch.js";
import { toPicture } from "../src/cameras/picture.js";
import { type FakeCamera, fakeCamera, picture, testNet } from "./cameraHelpers.js";

let cam: FakeCamera;
beforeAll(async () => {
  cam = await fakeCamera();
});
afterAll(() => cam?.close());
beforeEach(() => {
  cam.asked.length = 0;
  cam.handle = cam.jpeg;
});

const NONE: CameraLogin = { kind: "none" };
const PASSWORD: CameraLogin = { kind: "password", username: "viewer", password: "pa:ss wörd" };
const get = (path = "/snap.jpg", login: CameraLogin = NONE, opts = {}, camNet = testNet()) =>
  fetchBytes(new URL(path, cam.origin), login, camNet, { totalMs: 1500, ...opts });
/** Why it failed; a CameraError only ever says its fixed message. */
const why = async (p: Promise<unknown>): Promise<CameraErrorReason> => {
  const err = await p.then(
    () => null,
    (e: unknown) => e,
  );
  expect(err).toBeInstanceOf(CameraError);
  return (err as CameraError).reason;
};

describe("which addresses are the home network", () => {
  it("takes private, VPN and unique local addresses, mapped ones too", () => {
    for (const ip of [
      "10.0.0.1",
      "10.255.255.255",
      "172.16.0.1",
      "172.31.255.254",
      "192.168.1.20",
      "100.64.0.1",
      "100.127.255.254",
      "fd12:3456:789a::1",
      "fc00::1",
      "::ffff:192.168.1.20",
      "::ffff:c0a8:0114",
    ])
      expect([ip, isHomeAddress(ip)]).toEqual([ip, true]);
  });

  it("refuses everything else, however it is written", () => {
    for (const ip of [
      "127.0.0.1",
      "127.8.8.8",
      "0.0.0.0",
      "169.254.169.254",
      "169.254.1.1",
      "224.0.0.1",
      "255.255.255.255",
      "8.8.8.8",
      "172.15.0.1",
      "172.32.0.1",
      "192.167.1.1",
      "100.63.255.255",
      "100.128.0.1",
      "100.100.100.200",
      "::",
      "::1",
      "fe80::1",
      "fe80::1%eth0",
      "ff02::1",
      "2001:db8::1",
      "2606:4700::1111",
      "fd00:ec2::254",
      "::ffff:127.0.0.1",
      "::ffff:7f00:1",
      "0:0:0:0:0:ffff:7f00:0001",
      "::ffff:169.254.169.254",
      "::ffff:0.0.0.0",
      "::ffff:8.8.8.8",
      "::127.0.0.1",
      "64:ff9b::a00:1",
      "2002:7f00:1::",
      "",
      "camera.example",
      "192.168.1",
    ])
      expect([ip, isHomeAddress(ip)]).toEqual([ip, false]);
  });

  it("odd spellings of an address are read as the address they mean, then refused", async () => {
    for (const host of ["2130706433", "0x7f.1", "0177.0.0.1", "127.1", "[::ffff:127.0.0.1]", "[::1]", "0"])
      expect([host, await why(fetchBytes(new URL(`http://${host}:${cam.port}/`), NONE, homeNet))]).toEqual([
        host,
        "address_refused",
      ]);
    expect(cam.asked).toEqual([]);
  });

  it("the address on its face: http or https, and no login in it", () => {
    expect(cameraUrlProblem("http://192.168.1.20/snap.jpg?channel=1")).toBeNull();
    expect(CameraUrlSchema.parse(" HTTP://Cam.example:80/a#frag ")).toBe("http://cam.example/a");
    for (const url of [
      "rtsp://192.168.1.20/",
      "file:///etc/passwd",
      "ftp://192.168.1.20/",
      "192.168.1.20/snap.jpg",
      "http://",
      "javascript:alert(1)",
      "http://user:pass@192.168.1.20/",
      "http://user@192.168.1.20/",
      "http://@192.168.1.20/",
    ])
      expect([url, cameraUrlProblem(url)]).toEqual([url, expect.any(String)]);
  });
});

describe("connecting", () => {
  it("connects to the address it checked and looks the name up once (rebinding)", async () => {
    let lookups = 0;
    const camNet = testNet();
    // The second answer would be another address.
    camNet.lookup = async () => [{ address: lookups++ ? "169.254.169.254" : "127.0.0.1", family: 4 }];
    cam.handle = (req, res) =>
      req.headers.authorization
        ? cam.jpeg(req, res)
        : res.writeHead(401, { "www-authenticate": 'Basic realm="cam"' }).end();
    const url = new URL(`http://cam.example:${cam.port}/snap.jpg`);
    expect((await fetchBytes(url, PASSWORD, camNet)).bytes.length).toBeGreaterThan(100);
    // Both requests, the login's too, went to the one address looked up.
    expect(lookups).toBe(1);
    expect(cam.asked.map((a) => a.host)).toEqual([`cam.example:${cam.port}`, `cam.example:${cam.port}`]);
  });

  it("refuses a name that points anywhere else, and takes the home address of several", async () => {
    const camNet = testNet({ out: ["93.184.216.34"], meta: ["169.254.169.254"], both: ["2606:4700::1", "127.0.0.1"] });
    const to = (host: string) => fetchBytes(new URL(`http://${host}:${cam.port}/`), NONE, camNet);
    expect(await why(to("out"))).toBe("address_refused");
    expect(await why(to("meta"))).toBe("address_refused");
    expect(cam.asked).toEqual([]);
    expect((await to("both")).bytes.length).toBeGreaterThan(100);
  });

  it("never follows a redirect", async () => {
    cam.handle = (_req, res) => res.writeHead(302, { location: `${cam.origin}/elsewhere` }).end();
    expect(await why(get())).toBe("redirected");
    expect(cam.asked).toHaveLength(1);
  });

  it("nothing answers: an unknown name, a closed port, silence, a stalled body, a cut connection", async () => {
    const closed = net.createServer().listen(0, "127.0.0.1");
    await new Promise((r) => closed.once("listening", r));
    const { port } = closed.address() as net.AddressInfo;
    await new Promise((r) => closed.close(r));
    expect(await why(fetchBytes(new URL("http://nowhere.example/"), NONE, testNet()))).toBe("unreachable");
    expect(await why(fetchBytes(new URL(`http://127.0.0.1:${port}/`), NONE, testNet()))).toBe("unreachable");
    cam.handle = () => undefined;
    expect(await why(get("/", NONE, { totalMs: 150 }))).toBe("unreachable");
    cam.handle = (_req, res) => void res.writeHead(200, { "content-type": "image/jpeg" }).write("abc");
    expect(await why(get("/", NONE, { totalMs: 150 }))).toBe("unreachable");
    cam.handle = (req) => req.socket.destroy();
    expect(await why(get())).toBe("unreachable");
    // A name lookup that never comes back.
    const stuck = { allowed: () => true, lookup: () => new Promise<never>(() => undefined) };
    expect(await why(get("http://x.example/", NONE, { totalMs: 100 }, stuck))).toBe("unreachable");
  });

  it("an answer that switches protocol ends too, before and after a login", async () => {
    const switching = "HTTP/1.1 101 Switching Protocols\r\nupgrade: x\r\nconnection: upgrade\r\n\r\n";
    cam.handle = (req) => void req.socket.write(switching);
    expect(await why(get("/", NONE, { totalMs: 300 }))).toBe("unreachable");
    cam.handle = (req, res) =>
      req.headers.authorization
        ? void req.socket.write(switching)
        : res.writeHead(401, { "www-authenticate": 'Basic realm="cam"' }).end();
    expect(await why(get("/", PASSWORD, { totalMs: 300 }))).toBe("unreachable");
  });

  it("https with a certificate nobody vouches for has its own reason, and gets no login", async () => {
    const dir = await mkdtemp(join(tmpdir(), "rhizel-cam-"));
    const [key, cert] = [join(dir, "key.pem"), join(dir, "cert.pem")];
    execFileSync(
      "openssl",
      ["req", "-x509", "-newkey", "ec", "-pkeyopt", "ec_paramgen_curve:prime256v1", "-nodes", "-days", "2"].concat([
        "-subj",
        "/CN=camera",
        "-addext",
        "subjectAltName=IP:127.0.0.1",
        "-keyout",
        key,
        "-out",
        cert,
      ]),
      { stdio: "ignore" },
    );
    let asked = 0;
    const tls = https.createServer({ key: await readFile(key), cert: await readFile(cert) }, (_req, res) => {
      asked++;
      res.end();
    });
    await rm(dir, { recursive: true });
    await new Promise<void>((done) => tls.listen(0, "127.0.0.1", done));
    try {
      const { port } = tls.address() as net.AddressInfo;
      const url = new URL(`https://127.0.0.1:${port}/`);
      expect(await why(fetchBytes(url, { kind: "token", token: "abc" }, testNet()))).toBe("untrusted_certificate");
      expect(asked).toBe(0);
    } finally {
      tls.closeAllConnections();
      await new Promise((done) => tls.close(done));
    }
    // Plain http behind an https address isn't about certificates.
    expect(await why(fetchBytes(new URL(`https://127.0.0.1:${cam.port}/`), NONE, testNet()))).toBe("unreachable");
  });
});

describe("what comes back", () => {
  const answer = (status: number, type: string | null, body: string | Buffer) => {
    cam.handle = (_req, res) => res.writeHead(status, type ? { "content-type": type } : {}).end(body);
  };

  it("a web page, a stream, an error, too much", async () => {
    answer(200, "text/html; charset=utf-8", "<html></html>");
    expect(await why(get())).toBe("not_a_picture");
    answer(200, "application/json", "{}");
    expect(await why(get())).toBe("not_a_picture");
    // A stream never ends: it is refused by its type, not by waiting.
    cam.handle = (_req, res) =>
      void res.writeHead(200, { "content-type": "multipart/x-mixed-replace; boundary=x" }).write("--x\r\n");
    expect(await why(get())).toBe("video_stream");
    answer(200, "video/mp4", "x");
    expect(await why(get())).toBe("video_stream");
    answer(404, "image/jpeg", "x");
    expect(await why(get())).toBe("error_answer");
    answer(500, null, "x");
    expect(await why(get())).toBe("error_answer");
    answer(200, "image/jpeg", Buffer.alloc(5000));
    expect(await why(get("/", NONE, { maxBytes: 4000 }))).toBe("bad_image");
  });

  it("stops reading a body without a length once it is too big", async () => {
    let sent = 0;
    cam.handle = (_req, res) => {
      res.writeHead(200, { "content-type": "image/jpeg" });
      const more = () => {
        if (res.destroyed) return;
        sent += 10_000;
        res.write(Buffer.alloc(10_000), () => setImmediate(more));
      };
      more();
    };
    expect(await why(get("/", NONE, { maxBytes: 50_000 }))).toBe("bad_image");
    const at = sent;
    await new Promise((r) => setTimeout(r, 100));
    expect(sent - at).toBeLessThan(2_000_000);
  });
});

describe("the login", () => {
  it("sends a password only when asked, and never a second guess", async () => {
    cam.handle = cam.jpeg;
    await get("/", PASSWORD);
    expect(cam.asked.map((a) => a.authorization)).toEqual([undefined]);

    cam.asked.length = 0;
    cam.handle = (_req, res) => res.writeHead(401, { "www-authenticate": 'Basic realm="cam"' }).end();
    expect(await why(get("/", PASSWORD))).toBe("login_refused");
    const basic = `Basic ${Buffer.from("viewer:pa:ss wörd").toString("base64")}`;
    expect(cam.asked.map((a) => a.authorization)).toEqual([undefined, basic]);

    cam.asked.length = 0;
    expect(await why(get("/", NONE))).toBe("login_needed");
    expect(cam.asked).toHaveLength(1);

    cam.asked.length = 0;
    cam.handle = (_req, res) => res.writeHead(401, { "www-authenticate": "Negotiate" }).end();
    expect(await why(get("/", PASSWORD))).toBe("login_unsupported");
    expect(cam.asked).toHaveLength(1);
  });

  it("sends a token at once", async () => {
    await get("/", { kind: "token", token: "abc.def" });
    cam.handle = (_req, res) => res.writeHead(401).end();
    expect(await why(get("/", { kind: "token", token: "abc.def" }))).toBe("login_refused");
    expect(cam.asked.map((a) => a.authorization)).toEqual(["Bearer abc.def", "Bearer abc.def"]);
  });

  for (const [algorithm, hash] of [
    ["MD5", "md5"],
    ["SHA-256", "sha256"],
  ] as const)
    it(`answers a ${algorithm} digest a camera can check`, async () => {
      const h = (s: string) => createHash(hash).update(s).digest("hex");
      cam.handle = (req, res) => {
        const [c] = parseChallenges([req.headers.authorization ?? ""]);
        const p = c?.params ?? {};
        const want = h(
          `${h("viewer:Cam, 1:pa:ss wörd")}:n0nce:${p.nc}:${p.cnonce}:auth:${h("GET:/snap.jpg?channel=1&q=a%20b")}`,
        );
        if (p.response === want && p.uri === req.url && p.opaque === "op") return cam.jpeg(req, res);
        // The old Basic beside it isn't used.
        return res
          .writeHead(401, {
            "www-authenticate": [
              'Basic realm="Cam, 1"',
              `Digest realm="Cam, 1", nonce="n0nce", opaque="op", qop="auth-int,auth", algorithm=${algorithm}`,
            ],
          })
          .end();
      };
      expect((await get("/snap.jpg?channel=1&q=a%20b", PASSWORD)).bytes.length).toBeGreaterThan(100);
      expect(cam.asked).toHaveLength(2);
    });

  it("gives the password once more when only the nonce had run out, and no more than that", async () => {
    let n = 0;
    const ask = (stale: boolean) => ({
      "www-authenticate": `Digest realm="", nonce="n${++n}", qop="auth"${stale ? ", stale=TRUE" : ""}`,
    });
    cam.handle = (req, res) =>
      req.headers.authorization?.includes('nonce="n2"')
        ? cam.jpeg(req, res)
        : res.writeHead(401, ask(req.headers.authorization !== undefined)).end();
    expect((await get("/", PASSWORD)).bytes.length).toBeGreaterThan(100);
    expect(cam.asked).toHaveLength(3);

    cam.asked.length = 0;
    cam.handle = (_req, res) => res.writeHead(401, ask(true)).end();
    expect(await why(get("/", PASSWORD))).toBe("login_refused");
    expect(cam.asked).toHaveLength(3);
  });

  it("matches the RFC 7616 example, prefers SHA-256 and leaves out what it can't do", () => {
    const params =
      'realm="http-auth@example.org", qop="auth, auth-int", nonce="7ypf/xlj9XXwfDPEoM4URrv/xwf94BcCAzFZH4GiTo0v"';
    const headers = [
      `Digest ${params}, algorithm=MD5, opaque="x", Digest ${params}, algorithm=SHA-256, opaque="FQhe/qaU925kfnzjCev0ciny7QMkPqMAFRtzCUYo5tdS"`,
    ];
    const login = { username: "Mufasa", password: "Circle of Life" };
    const cnonce = "f2/wE4q74E6zIJEtWaHKaf5wv/H5QzzpXusqGemxURZJ";
    const out = answerChallenge(headers, login, "/dir/index.html", cnonce)!;
    expect(out).toContain('response="753927fa0e85d155564e2e272a28d1802ca10daf4496794697cf8db5856cb6c1"');
    const md5 = answerChallenge([`Digest ${params}, algorithm=MD5`], login, "/dir/index.html", cnonce)!;
    expect(md5).toContain('response="8ca523f5e9506fed4657c9700eebdbec"');
    expect(answerChallenge(['Digest realm="a", nonce="b", qop="auth-int"'], login, "/")).toBeNull();
    expect(answerChallenge(['Digest realm="a", nonce="b", algorithm=SHA-512-256'], login, "/")).toBeNull();
    // The old form without qop.
    expect(answerChallenge(['Digest realm="a", nonce="b"'], login, "/")).not.toContain("cnonce");
  });
});

describe("the picture", () => {
  it("is a new JPEG without the camera's metadata, whatever still format came", async () => {
    for (const format of ["jpeg", "png", "webp", "gif"] as const) {
      const out = await toPicture(await picture("#a33", format));
      const meta = await sharp(out).metadata();
      expect([format, meta.format, meta.width, meta.exif]).toEqual([format, "jpeg", 64, undefined]);
      expect(out.includes("camera-owner-name")).toBe(false);
    }
  });

  it("is shrunk to a screen's size", async () => {
    const big = await sharp({ create: { width: 4000, height: 3000, channels: 3, background: "#fff" } })
      .jpeg()
      .toBuffer();
    const { width, height } = await sharp(await toPicture(big)).metadata();
    expect([width, height]).toEqual([1920, 1440]);
  });

  it("refuses a page in disguise, SVG, a cut-off picture and too many pixels", async () => {
    expect(await why(toPicture(Buffer.from("<!doctype html><p>Log in")))).toBe("not_a_picture");
    expect(await why(toPicture(Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"/>')))).toBe("not_a_picture");
    expect(await why(toPicture(Buffer.from("no picture")))).toBe("bad_image");
    expect(await why(toPicture(Buffer.alloc(0)))).toBe("bad_image");
    const noise = await sharp({
      create: {
        width: 400,
        height: 400,
        channels: 3,
        background: "#fff",
        noise: { type: "gaussian", mean: 128, sigma: 50 },
      },
    })
      .jpeg()
      .toBuffer();
    expect(await why(toPicture(noise.subarray(0, noise.length / 2)))).toBe("bad_image");
    const huge = await sharp({ create: { width: 8000, height: 6000, channels: 3, background: "#fff" } })
      .png()
      .toBuffer();
    expect(await why(toPicture(huge))).toBe("bad_image");
  });
});

describe("when the picture was taken", () => {
  const dated = (headers: Record<string, string>) => async () => {
    const jpeg = await picture();
    cam.handle = (_req, res) => {
      res.sendDate = false;
      res.writeHead(200, { "content-type": "image/jpeg", ...headers }).end(jpeg);
    };
    return (await get()).ageMs;
  };
  const DATE = "Thu, 24 Dec 2015 14:20:00 GMT";

  it("is told by the camera's own clock, even a wrong one", async () => {
    expect(await dated({ date: DATE, "last-modified": "Thu, 24 Dec 2015 14:10:00 GMT" })()).toBe(600_000);
  });

  it("isn't known without both times, or when they can't be right", async () => {
    const modified = "Thu, 24 Dec 2015 14:10:00 GMT";
    for (const headers of [
      {},
      { date: DATE },
      { "last-modified": modified },
      { date: DATE, "last-modified": "yesterday" },
      { date: DATE, "last-modified": "Thu, 24 Dec 2015 14:20:01 GMT" },
      { date: DATE, "last-modified": "Thu, 01 Jan 1970 00:00:00 GMT" },
    ])
      expect(await dated(headers as Record<string, string>)()).toBeNull();
  });
});
