import { createHash } from "node:crypto";
import { readFile, stat } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { parseArgs, parseEnv } from "node:util";

const model = "gpt-6-luna";
const samplesPath = new URL(
  "../verification/capture-smoke-prg1WR/raw.json",
  import.meta.url,
);
const keyPath = fileURLToPath(
  new URL("../.env.decisions.local", import.meta.url),
);
const picks = { amazon: 0, etsy: 2, pinterest: 1 };
const question = {
  type: "choice",
  name: "patterned_phone_case",
  instructions:
    "Decide from the visible image: does the main product appear to be a phone case with a leopard or cheetah spot pattern?",
  choices: [
    {
      value: "yes",
      description: "Both the phone case and the animal spots are visible.",
    },
    {
      value: "no",
      description:
        "A different product or clearly different design is visible.",
    },
    {
      value: "unclear",
      description:
        "The image does not show enough detail to make the distinction.",
    },
  ],
};

function imageUrl(value) {
  const url = new URL(value);
  if (
    !["https:", "http:"].includes(url.protocol) ||
    url.username ||
    url.password
  ) {
    throw new Error("图片链接须使用 HTTP(S)，并且不能包含用户名或密码。");
  }
  return url.href;
}

async function localImage(path) {
  const info = await stat(path);
  if (!info.isFile() || info.size === 0 || info.size > 10 * 1024 * 1024) {
    throw new Error("请选择 10 MB 以内的本地图片文件。");
  }
  const bytes = await readFile(path);
  const header = bytes.subarray(0, 12).toString("hex");
  const mime = header.startsWith("ffd8ff")
    ? "image/jpeg"
    : header.startsWith("89504e470d0a1a0a")
      ? "image/png"
      : null;
  if (!mime) throw new Error("本测试脚本接受 JPEG 或 PNG 文件。");
  return {
    url: `data:${mime};base64,${bytes.toString("base64")}`,
    sha256: createHash("sha256").update(bytes).digest("hex"),
  };
}

async function requestDecision(url, key) {
  const started = performance.now();
  const response = await fetch("https://api.openai.com/v1/decisions", {
    method: "POST",
    headers: {
      Authorization: `Bearer ${key}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({
      model,
      input: [
        { role: "user", content: [{ type: "input_image", image_url: url }] },
      ],
      questions: [question],
    }),
    signal: AbortSignal.timeout(30_000),
  });
  const body = await response.json().catch(() => null);
  const result = {
    status: response.status,
    elapsedMs: Math.round(performance.now() - started),
    requestId: response.headers.get("x-request-id"),
  };
  if (!response.ok) {
    return {
      ...result,
      ok: false,
      errorCode: body?.error?.code,
      errorType: body?.error?.type,
    };
  }
  const answer = body?.answers?.find((entry) => entry.name === question.name);
  return {
    ...result,
    ok: answer?.type === "choice",
    model: body?.model,
    answer,
    usage: body?.usage,
  };
}

async function main() {
  const { values, positionals } = parseArgs({
    allowPositionals: true,
    options: {
      platform: { type: "string" },
      file: { type: "string" },
      url: { type: "string" },
      all: { type: "boolean" },
      "dry-run": { type: "boolean" },
    },
  });
  const [mode = "platform"] = positionals;
  if (
    positionals.length > 1 ||
    !["platform", "base64", "storage"].includes(mode) ||
    (values.all && mode !== "platform")
  ) {
    throw new Error(
      "用法：decisions-image-smoke.mjs [platform|base64|storage] [--platform amazon|etsy|pinterest] [--all|--file 图片路径|--url 存储链接] [--dry-run]",
    );
  }
  const platform = values.platform;
  if (
    (platform && !Object.hasOwn(picks, platform)) ||
    (mode !== "platform" && !platform)
  ) {
    throw new Error("请选择样本所属平台：amazon、etsy 或 pinterest。");
  }
  if (
    (mode === "base64") !== Boolean(values.file) ||
    (mode === "storage") !== Boolean(values.url)
  ) {
    throw new Error("base64 需要 --file，storage 需要 --url。");
  }

  const records = JSON.parse(await readFile(samplesPath, "utf8"));
  const samples = (platform ? [platform] : Object.keys(picks)).flatMap(
    (source) => {
      const products = records.filter((record) => record.platform === source);
      return values.all ? products : [products[picks[source]]];
    },
  );
  let key;
  if (!values["dry-run"]) {
    key = parseEnv(await readFile(keyPath, "utf8")).OPENAI_API_KEY?.trim();
    if (!key)
      throw new Error(
        "请先把 OpenAI Key 填到 .env.decisions.local 的 OPENAI_API_KEY= 后面。",
      );
  }
  for (const sample of samples) {
    const image =
      mode === "base64"
        ? await localImage(values.file)
        : { url: imageUrl(mode === "platform" ? sample.imageUrl : values.url) };
    const context = {
      mode,
      platform: sample.platform,
      title: sample.title,
      sha256: image.sha256,
    };
    if (values["dry-run"]) {
      console.log(
        JSON.stringify({
          ...context,
          model,
          imageHost:
            mode === "base64" ? undefined : new URL(image.url).hostname,
          ready: true,
        }),
      );
      continue;
    }
    const result = await requestDecision(image.url, key).catch((error) => ({
      ok: false,
      errorType: error.cause?.code ?? error.name,
    }));
    console.log(JSON.stringify({ ...context, ...result }));
    if (!result.ok) process.exitCode = 1;
    if ([401, 403, 429].includes(result.status)) break;
  }
}

main().catch((error) => {
  console.error(error instanceof TypeError ? "测试参数无效。" : error.message);
  process.exitCode = 1;
});
