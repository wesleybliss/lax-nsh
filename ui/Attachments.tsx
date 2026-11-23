import { effect, Image, openUrl, signal, Text, View } from "nsh";
import { writeFile } from "fs/promises";
import * as path from "path";
import { imageCacheGet, imageCachePut } from "../imageCache";
import type { FileAttachment } from "../models";
import { createLaxPaths, homeDir } from "../paths";
import type { ThemeColors } from "./theme";

function isImage(f: FileAttachment): boolean {
  return (
    f.mimetype.startsWith("image/") ||
    /\.(png|jpe?g|gif|webp|bmp|svg)$/i.test(f.name || f.url || "")
  );
}

function toDataUrl(mime: string, bytes: Uint8Array): string {
  let bin = "";
  for (let i = 0; i < bytes.length; i++) bin += String.fromCharCode(bytes[i]!);
  return `data:${mime || "application/octet-stream"};base64,${btoa(bin)}`;
}

export function Attachments(props: {
  files: FileAttachment[];
  colors: () => ThemeColors;
  download?: (url: string) => Promise<Uint8Array>;
}) {
  if (props.files.length === 0) return null;
  return (
    <View class="mt-1 flex-row flex-wrap gap-2">
      <Each of={props.files} key={(f) => f.id || f.url || f.name}>
        {(f) => (
          <FileChip
            file={f()}
            colors={props.colors}
            download={props.download}
          />
        )}
      </Each>
    </View>
  );
}

function FileChip(props: {
  file: FileAttachment;
  colors: () => ThemeColors;
  download?: (url: string) => Promise<Uint8Array>;
}) {
  const f = props.file;
  const colors = props.colors;
  const src = signal<string | null>(null);
  const hover = signal(false);
  const image = isImage(f);
  const remote = f.thumb || f.url || f.link;

  effect(() => {
    if (!image || !remote || src()) return;
    if (!props.download) {
      src.set(remote);
      return;
    }
    void (async () => {
      try {
        const paths = createLaxPaths();
        let bytes = await imageCacheGet(paths, remote);
        if (!bytes) {
          bytes = await props.download!(remote);
          await imageCachePut(paths, remote, bytes);
        }
        src.set(toDataUrl(f.mimetype || "image/png", bytes));
      } catch {
        src.set(f.thumb || f.url || f.link || null);
      }
    })();
  });

  const saveToDownloads = async () => {
    const url = f.url || f.link || f.thumb;
    if (!url || !props.download) {
      if (f.link) void openUrl(f.link);
      return;
    }
    try {
      const bytes = await props.download(url);
      const name = (f.name || "download").replace(/[/\\?%*:|"<>]/g, "_");
      const dest = path.join(homeDir(), "Downloads", name);
      await writeFile(dest, bytes);
    } catch {
      if (f.link) void openUrl(f.link);
    }
  };

  if (image) {
    const w = Math.min(240, f.thumbW || 160);
    const h = f.thumbH && f.thumbW ? Math.round((w * f.thumbH) / f.thumbW) : 120;
    return (
      <View
        class="relative overflow-hidden rounded-md"
        onMouseEnter={() => hover.set(true)}
        onMouseLeave={() => hover.set(false)}
        testID={`file-${f.id || f.name}`}
      >
        {src() ? (
          <Image
            src={src()!}
            class="rounded-md"
            style={{ width: w, height: h, objectFit: "cover" }}
          />
        ) : (
          <View
            class="items-center justify-center rounded-md"
            style={{ width: w, height: h, backgroundColor: colors().rail }}
          >
            <Text class="text-[12px]" style={{ color: colors().muted }}>
              …
            </Text>
          </View>
        )}
        {hover() ? (
          <View
            role="button"
            onPress={() => void saveToDownloads()}
            class="absolute bottom-1 right-1 rounded px-2 py-0.5"
            style={{ backgroundColor: "rgba(0,0,0,0.65)" }}
          >
            <Text class="text-[11px] text-white">Download</Text>
          </View>
        ) : null}
      </View>
    );
  }

  return (
    <View
      role="button"
      onPress={() => {
        if (f.link) void openUrl(f.link);
        else void saveToDownloads();
      }}
      onMouseEnter={() => hover.set(true)}
      onMouseLeave={() => hover.set(false)}
      class="flex-row items-center gap-2 rounded-full border px-3 py-1"
      style={{ borderColor: colors().border, backgroundColor: colors().surface }}
      testID={`file-${f.id || f.name}`}
    >
      <Text class="text-[13px]" style={{ color: colors().accent, numberOfLines: 1 }}>
        {f.name || "file"}
      </Text>
      {hover() ? (
        <View role="button" onPress={() => void saveToDownloads()}>
          <Text class="text-[11px]" style={{ color: colors().muted }}>
            ↓
          </Text>
        </View>
      ) : null}
    </View>
  );
}
