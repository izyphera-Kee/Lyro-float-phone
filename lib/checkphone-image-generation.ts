import type {
  CheckPhoneAppId,
  CheckPhoneImageFields,
  CheckPhoneSnapshot,
} from "./checkphone-config";
import {
  generateImageFromConfiguredApi,
  resolveConfiguredImageGenerationSettings,
} from "./image-generation-service";
import { storeMediaBlob } from "./media-cache-storage";
import { readPhoneSnapshotCache, updatePhoneSnapshot } from "./checkphone-storage";
import { photoSubjects } from "./image-reference-selection";
import { loadCharacters } from "./character-storage";

export const CHECKPHONE_IMAGES_UPDATED_EVENT = "checkphone-images-updated";

type VisualItem = CheckPhoneImageFields & {
  id: string;
  [key: string]: unknown;
};

type ImageShape = "square" | "portrait" | "landscape" | "standard";

type ImageJob = {
  collection: string;
  item: VisualItem;
  scene: string;
  personal: boolean;
  shape: ImageShape;
  kind: "photo" | "video";
};

const MAX_CONCURRENT_IMAGES = 2;
const MAX_AUTO_IMAGES_PER_SNAPSHOT = 3;
const OWNER_SELFIE = /自拍|本人出镜|自己出镜|selfie|self-portrait/i;
const PERSON_IN_SCENE = /人物|自拍|人像|合照|合影|全身照|半身照|特写|出镜|镜头前|男(?:人|子|孩|生)|女(?:人|子|孩|生)|少女|少年|脸部|人脸|人群|背影|一[位名]人|一个人(?:坐|站|走|躺)|(?:他|她)(?:正|在|坐|站|走|躺|看|穿|拿|靠|倚)|\b(?:selfies?|portraits?|people|persons?|women|woman|men|man|girls?|boys?|faces?|human|model|driver|couple|group photos?)\b/i;
const scheduled = new Set<string>();
const queue: Array<{ key: string; run: () => Promise<void> }> = [];
let activeCount = 0;

function cleanScene(value: unknown): string {
  return typeof value === "string" ? value.trim() : "";
}

function joinScene(...values: unknown[]): string {
  return values.map(cleanScene).filter(Boolean).join("\n").trim();
}

function itemsFrom(payload: Record<string, unknown>, collection: string): VisualItem[] {
  const value = payload[collection];
  if (!Array.isArray(value)) return [];
  return value.filter((item): item is VisualItem => Boolean(
    item && typeof item === "object" && typeof (item as { id?: unknown }).id === "string",
  ));
}

function buildJobs(snapshot: CheckPhoneSnapshot): ImageJob[] {
  if (!snapshot.payload || typeof snapshot.payload !== "object") return [];
  const payload = snapshot.payload as Record<string, unknown>;
  const jobs: ImageJob[] = [];

  const add = (
    collection: string,
    personal: boolean,
    shape: ImageShape,
    kind: ImageJob["kind"],
    sceneFor: (item: VisualItem) => string,
  ) => {
    for (const item of itemsFrom(payload, collection)) {
      const scene = sceneFor(item).trim();
      if (scene) jobs.push({ collection, item, scene, personal, shape, kind });
    }
  };

  switch (snapshot.appId) {
    case "photos":
      add("photos", true, "standard", "photo", (item) => joinScene(item.title, item.description, item.locationLabel));
      break;
    case "instagram":
      add("posts", true, "square", "photo", (item) => joinScene(item.imageDescription, item.caption, item.location));
      break;
    case "xiaohongshu":
      add("homeNotes", false, "portrait", "photo", (item) => joinScene(item.imageDescription, item.title, item.body));
      add("videoNotes", false, "portrait", "video", (item) => joinScene(item.videoDescription, item.imageDescription, item.title, item.body));
      add("myNotes", true, "portrait", "photo", (item) => joinScene(item.imageDescription, item.title, item.body));
      break;
    case "weibo":
      add("homePosts", false, "standard", "photo", (item) => joinScene(item.mediaDescription, item.body));
      add("myPosts", true, "standard", "photo", (item) => joinScene(item.mediaDescription, item.body));
      break;
    case "douyin":
      add("works", true, "portrait", "video", (item) => joinScene(item.videoDescription, item.title, item.caption));
      add("savedVideos", false, "portrait", "video", (item) => joinScene(item.videoDescription, item.title, item.caption));
      add("likedVideos", false, "portrait", "video", (item) => joinScene(item.videoDescription, item.title, item.caption));
      break;
    case "x":
      add("posts", true, "landscape", "photo", (item) => cleanScene(item.mediaDescription));
      add("media", true, "landscape", "photo", (item) => cleanScene(item.mediaDescription));
      add("likes", false, "landscape", "photo", (item) => cleanScene(item.mediaDescription));
      break;
    case "bilibili":
      add("watchHistory", false, "landscape", "video", (item) => joinScene(item.visualDescription, item.title));
      add("favorites", false, "landscape", "video", (item) => joinScene(item.visualDescription, item.title));
      break;
    case "youtube":
      add("watchHistory", false, "landscape", "video", (item) => joinScene(item.title, item.channelName, item.stateNote));
      add("watchLater", false, "landscape", "video", (item) => joinScene(item.title, item.channelName, item.stateNote));
      add("likedVideos", false, "landscape", "video", (item) => joinScene(item.title, item.channelName, item.stateNote));
      break;
    default:
      break;
  }

  return jobs;
}

function isCurrentSnapshot(snapshot: CheckPhoneSnapshot): boolean {
  const current = readPhoneSnapshotCache(snapshot.characterId, snapshot.appId);
  return current?.id === snapshot.id && current.updatedAt === snapshot.updatedAt;
}

function dispatchImageUpdate(snapshot: CheckPhoneSnapshot): void {
  if (typeof window === "undefined") return;
  window.dispatchEvent(new CustomEvent(CHECKPHONE_IMAGES_UPDATED_EVENT, { detail: snapshot.id }));
}

async function updateImageItem(
  snapshot: CheckPhoneSnapshot,
  collection: string,
  itemId: string,
  expectedStatus: CheckPhoneImageFields["imageGenerationStatus"],
  patch: CheckPhoneImageFields,
): Promise<boolean> {
  let changed = false;
  await updatePhoneSnapshot<Record<string, unknown>>(
    snapshot.characterId,
    snapshot.appId,
    (current) => {
      if (current.id !== snapshot.id || current.updatedAt !== snapshot.updatedAt) return current;
      const payload = current.payload;
      const items = itemsFrom(payload, collection);
      const target = items.find((entry) => entry.id === itemId);
      if (!target || target.imageMediaRef || target.imageGenerationStatus !== expectedStatus) return current;
      changed = true;
      return {
        ...current,
        payload: {
          ...payload,
          [collection]: items.map((entry) => entry.id === itemId ? { ...entry, ...patch } : entry),
        },
      };
    },
  );
  if (isCurrentSnapshot(snapshot)) dispatchImageUpdate(snapshot);
  return changed;
}

async function cropToSquare(blob: Blob): Promise<Blob> {
  if (typeof document === "undefined" || typeof createImageBitmap !== "function") return blob;
  const bitmap = await createImageBitmap(blob);
  try {
    if (bitmap.width === bitmap.height) return blob;
    const size = Math.min(bitmap.width, bitmap.height);
    const canvas = document.createElement("canvas");
    canvas.width = size;
    canvas.height = size;
    const context = canvas.getContext("2d");
    if (!context) return blob;
    context.drawImage(bitmap, (bitmap.width - size) / 2, (bitmap.height - size) / 2, size, size, 0, 0, size, size);
    return await new Promise<Blob>((resolve) => {
      canvas.toBlob((result) => resolve(result || blob), blob.type || "image/png", 0.94);
    });
  } finally {
    bitmap.close();
  }
}

function framingFor(job: ImageJob): string {
  if (job.shape === "square") return "正方形 1:1 构图";
  if (job.shape === "portrait") return "适合手机竖屏信息流的 3:4 竖幅构图";
  if (job.shape === "landscape") return "适合视频缩略图的 16:9 横幅构图";
  return "自然的社交媒体配图构图";
}

function generationDescription(job: ImageJob, preserveCharacterIdentity: boolean): string {
  const medium = job.kind === "video" ? "视频画面或封面" : "照片";
  return [
    `生成一张${medium}，${framingFor(job)}。`,
    "真实摄影或高质量写实画面，光线、材质和景深自然，像真实手机或相机拍摄。",
    preserveCharacterIdentity
      ? "人物必须与角色参考图是同一个成年人：严格保持五官比例、脸型、眼型、鼻形、唇形与辨识度，不换脸、不混脸、不过度美化；只改变姿势、表情、服装、光线和环境。"
      : "",
    "画面中不要出现任何文字、字幕、标志、水印、边框、按钮或社交媒体界面。",
    `画面内容：${job.scene}`,
  ].filter(Boolean).join("\n");
}

function drainQueue(): void {
  while (activeCount < MAX_CONCURRENT_IMAGES && queue.length > 0) {
    const job = queue.shift();
    if (!job) break;
    activeCount += 1;
    void job.run().catch((error) => {
      console.warn("[CheckPhoneImages] background generation failed:", error);
    }).finally(() => {
      scheduled.delete(job.key);
      activeCount -= 1;
      drainQueue();
    });
  }
}

function enqueueJob(snapshot: CheckPhoneSnapshot, job: ImageJob, manual = false): boolean {
  if (job.item.imageMediaRef || job.item.imageGenerationStatus === "generated" || (!manual && job.item.imageGenerationStatus === "failed")) return false;
  const key = JSON.stringify([snapshot.id, snapshot.updatedAt, job.collection, job.item.id]);
  if (scheduled.has(key)) return true;

  const processImage = async () => {
    if (!isCurrentSnapshot(snapshot)) return;
    const settings = resolveConfiguredImageGenerationSettings(snapshot.characterId, "checkphone");
    if (!settings.enabled) return;

    const initialStatus = job.item.imageGenerationStatus;
    // A pending item is an observer, never a new paid request. With the
    // origin lock held, a still-pending record has lost its original page.
    if (initialStatus === "pending") {
      if (typeof navigator === "undefined" || !navigator.locks) {
        // No cross-tab lock: let the other page finish before offering a manual retry.
        await new Promise<void>(resolve => setTimeout(resolve, 8 * 60_000));
      }
      if (isCurrentSnapshot(snapshot)) {
        await updateImageItem(snapshot, job.collection, job.item.id, "pending", {
          imageGenerationStatus: "failed",
          imageGenerationError: "上次生成中断，请确认后再手动重试。",
        });
      }
      return;
    }
    if (!await updateImageItem(snapshot, job.collection, job.item.id, initialStatus, {
      imageGenerationStatus: "pending",
      imageGenerationError: undefined,
    })) return;

    let failure = "图片生成失败，请稍后刷新内容重试。";
    try {
      const ownerName = loadCharacters().find((character) => character.id === snapshot.characterId)?.name.trim();
      // Keep the original automatic slots. Captions are not evidence of who is in the picture.
      const item = job.item;
      const visual = job.personal && [item.videoDescription, item.imageDescription, item.mediaDescription, item.description].map(cleanScene).find(Boolean);
      const scene = visual || job.scene;
      const subjects = photoSubjects(scene, ownerName);
      const shouldUseCharacterReference = job.personal && subjects.character;
      const containsPerson = shouldUseCharacterReference || subjects.user || PERSON_IN_SCENE.test(scene.replace(/特写/g, ""));
      const result = await generateImageFromConfiguredApi({
        description: generationDescription({ ...job, scene }, shouldUseCharacterReference),
        characterId: snapshot.characterId,
        appId: "checkphone",
        useReferenceImage: shouldUseCharacterReference,
        includeUserReferenceImage: false,
        ...(!shouldUseCharacterReference ? { referenceSelection: { character: false, user: false } } : {}),
        composition: containsPerson ? "explicit-people" : "no-people",
        portraitOutput: job.shape === "portrait",
        landscapeOutput: job.shape === "landscape",
        persistResult: false,
        settings,
      });
      if (!result) {
        failure = "生图配置未启用或缺少 API 配置。";
      } else if (isCurrentSnapshot(snapshot)) {
        const finalBlob = job.shape === "square" ? await cropToSquare(result.blob) : result.blob;
        const mediaRef = await storeMediaBlob(finalBlob, finalBlob.type || result.mimeType, "image");
        await updateImageItem(snapshot, job.collection, job.item.id, "pending", {
          imageMediaRef: mediaRef,
          imageGenerationPrompt: result.prompt,
          imageGenerationUsedReference: result.usedReferenceImage,
          imageGenerationStatus: "generated",
          imageGenerationError: undefined,
        });
        return;
      } else {
        return;
      }
    } catch (error) {
      const detail = error instanceof Error ? error.message : "未知错误";
      failure = detail.length > 180 ? `${detail.slice(0, 180)}…` : detail;
    }

    await updateImageItem(snapshot, job.collection, job.item.id, "pending", {
      imageGenerationStatus: "failed",
      imageGenerationError: failure,
    });
  };

  const run = async () => {
    if (typeof navigator !== "undefined" && navigator.locks) {
      // Wait for the original tab to persist the result, then re-read it
      // through the atomic status check. Closing a tab releases its lock.
      await navigator.locks.request("float:checkphone:" + key, processImage);
    } else {
      await processImage();
    }
  };
  scheduled.add(key);
  // Observers must never occupy either of the two paid generation slots.
  if (job.item.imageGenerationStatus === "pending") {
    void run().catch(error => console.warn("[CheckPhoneImages] pending image:", error))
      .finally(() => scheduled.delete(key));
  } else {
    queue.push({ key, run });
  }
  return true;
}

/** Queue images only for the app the user has opened; this avoids generating every app at once. */
export function enqueueCheckPhoneImages(snapshot: CheckPhoneSnapshot): void {
  if (typeof window === "undefined") return;
  const settings = resolveConfiguredImageGenerationSettings(snapshot.characterId, "checkphone");
  if (!settings.enabled) return;
  const ownerName = loadCharacters().find((character) => character.id === snapshot.characterId)?.name.trim();
  const depictsOwner = (job: ImageJob) => Boolean((ownerName && job.scene.includes(ownerName)) || OWNER_SELFIE.test(job.scene));
  // NPC feeds are always opt-in. Prioritize clear owner portraits, then personal scenery.
  // Select the same first three slots even after generation succeeds or fails: reopening a snapshot never advances the quota.
  const jobs = buildJobs(snapshot);
  const autoJobs = jobs.filter(job => job.personal && (depictsOwner(job) || !PERSON_IN_SCENE.test(job.scene)))
    .sort((a, b) => Number(depictsOwner(b)) - Number(depictsOwner(a)))
    .slice(0, MAX_AUTO_IMAGES_PER_SNAPSHOT);
  for (const job of autoJobs) enqueueJob(snapshot, job);
  // Also observe manual jobs outside the three auto slots without resending.
  for (const job of jobs) {
    if (job.item.imageGenerationStatus === "pending") enqueueJob(snapshot, job);
  }
  drainQueue();
}

/** An explicit tap may request any single image, including an NPC image or a failed image. */
export function enqueueCheckPhoneSelectedImage(snapshot: CheckPhoneSnapshot, image: CheckPhoneImageFields): boolean {
  if (typeof window === "undefined" || !isCurrentSnapshot(snapshot)) return false;
  const settings = resolveConfiguredImageGenerationSettings(snapshot.characterId, "checkphone");
  if (!settings.enabled) return false;
  const jobs = buildJobs(snapshot);
  const id = (image as Partial<VisualItem>).id;
  const candidates = id ? jobs.filter(job => job.item.id === id) : [];
  const job = jobs.find(candidate => candidate.item === image) ?? (candidates.length === 1 ? candidates[0] : undefined);
  if (!job) return false;
  const accepted = enqueueJob(snapshot, job, true);
  if (accepted) drainQueue();
  return accepted;
}

export function checkPhoneAppSupportsGeneratedImages(appId: CheckPhoneAppId): boolean {
  return ["photos", "instagram", "xiaohongshu", "weibo", "douyin", "x", "bilibili", "youtube"].includes(appId);
}
