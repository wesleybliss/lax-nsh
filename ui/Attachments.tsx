import { effect, Image, openUrl, signal, Text, View } from "nsh";
import { Dialog } from "nsh/base";
import type { FileAttachment } from "../models";
import { imageCacheGet, imageCachePut } from "../imageCache";
import { createLaxPaths } from "../paths";
import { downloadsDir, saveUnique, tildePath } from "./downloads";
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
  onSaved?: (path: string) => void;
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
            onSaved={props.onSaved}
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
  onSaved?: (path: string) => void;
}) {
  const f = props.file;
  const colors = props.colors;
  const src = signal<string | null>(null);
  const hover = signal(false);
  const previewOpen = signal(false);
  const saving = signal(false);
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
    saving.set(true);
    try {
      const bytes = await props.download(url);
      const folder = await downloadsDir();
      const dest = await saveUnique(folder, f.name || "download", bytes);
      props.onSaved?.(tildePath(dest));
    } catch {
      if (f.link) void openUrl(f.link);
    } finally {
      saving.set(false);
    }
  };

  if (image) {
    const w = Math.min(240, f.thumbW || 160);
    const h = f.thumbH && f.thumbW ? Math.round((w * f.thumbH) / f.thumbW) : 120;
    return (
      <>
        <View
          class="relative overflow-hidden rounded-md"
          onMouseEnter={() => hover.set(true)}
          onMouseLeave={() => hover.set(false)}
          testID={`file-${f.id || f.name}`}
        >
          <View
            role="button"
            onPress={() => previewOpen.set(true)}
            accessibilityLabel={`Open ${f.name || "image"}`}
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
          </View>
          {hover() ? (
            <View
              role="button"
              onPress={() => void saveToDownloads()}
              class="absolute bottom-1 right-1 rounded px-2 py-0.5"
              style={{ backgroundColor: "rgba(0,0,0,0.65)" }}
            >
              <Text class="text-[11px] text-white">
                {saving() ? "Saving…" : "Download"}
              </Text>
            </View>
          ) : null}
        </View>

        <Dialog
          open={previewOpen()}
          closeOnEscape
          closeOnBackdropPress
          onOpenChange={({ open }) => previewOpen.set(open)}
          backdropClass="bg-black/90"
          class="max-h-[90%] max-w-[90%] rounded-xl p-0 shadow-2xl"
          style={{ backgroundColor: "#111" }}
          accessibilityLabel={f.name || "Image"}
        >
          <View style={{ width: 880, maxWidth: "90%" }}>
            <View class="h-12 flex-row items-center gap-2 px-4">
              <Text
                class="flex-1 text-[14px] font-semibold text-white"
                style={{ numberOfLines: 1 }}
              >
                {f.name || "Image"}
              </Text>
              <View
                role="button"
                onPress={() => void saveToDownloads()}
                class="rounded-md px-3 py-1.5 hover:bg-white/10"
              >
                <Text class="text-[13px] text-white">Download</Text>
              </View>
              {f.link ? (
                <View
                  role="button"
                  onPress={() => void openUrl(f.link)}
                  class="rounded-md px-3 py-1.5 hover:bg-white/10"
                >
                  <Text class="text-[13px] text-white">Open</Text>
                </View>
              ) : null}
              <View
                role="button"
                onPress={() => previewOpen.set(false)}
                class="rounded-md px-3 py-1.5 hover:bg-white/10"
              >
                <Text class="text-[13px] text-white">Close</Text>
              </View>
            </View>
            <View class="items-center justify-center px-6 pb-6">
              {src() ? (
                <Image
                  src={src()!}
                  class="rounded-md"
                  style={{ maxHeight: 640, maxWidth: "100%", objectFit: "contain" }}
                />
              ) : null}
            </View>
          </View>
        </Dialog>
      </>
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
      <Text class="text-[13px]">📎</Text>
      <Text class="text-[13px]" style={{ color: colors().accent, numberOfLines: 1 }}>
        {f.name || "file"}
      </Text>
      {hover() ? (
        <View role="button" onPress={() => void saveToDownloads()}>
          <Text class="text-[11px]" style={{ color: colors().muted }}>
            {saving() ? "…" : "↓"}
          </Text>
        </View>
      ) : null}
    </View>
  );
}
