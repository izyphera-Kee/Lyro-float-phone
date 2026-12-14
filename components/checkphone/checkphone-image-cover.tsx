"use client";

import {
  useEffect,
  type CSSProperties,
  type Dispatch,
  type ReactNode,
  type SetStateAction,
} from "react";
import { ShownImage } from "@/components/ui/shown-image";
import type { CheckPhoneImageFields, CheckPhoneSnapshot } from "@/lib/checkphone-config";
import {
  CHECKPHONE_IMAGES_UPDATED_EVENT,
  enqueueCheckPhoneImages,
} from "@/lib/checkphone-image-generation";
import { readPhoneSnapshotCache } from "@/lib/checkphone-storage";

export function useCheckPhoneImageAutomation<Payload>(
  snapshot: CheckPhoneSnapshot<Payload> | null,
  setSnapshot: Dispatch<SetStateAction<CheckPhoneSnapshot<Payload> | null>>,
): void {
  useEffect(() => {
    if (!snapshot) return;
    enqueueCheckPhoneImages(snapshot as CheckPhoneSnapshot);
  }, [snapshot?.id, snapshot?.updatedAt]);

  useEffect(() => {
    if (!snapshot) return;
    const snapshotId = snapshot.id;
    const characterId = snapshot.characterId;
    const appId = snapshot.appId;
    const handleUpdate = (event: Event) => {
      if ((event as CustomEvent<string>).detail !== snapshotId) return;
      setSnapshot(readPhoneSnapshotCache<Payload>(characterId, appId));
    };
    window.addEventListener(CHECKPHONE_IMAGES_UPDATED_EVENT, handleUpdate);
    return () => window.removeEventListener(CHECKPHONE_IMAGES_UPDATED_EVENT, handleUpdate);
  }, [snapshot?.id, snapshot?.characterId, snapshot?.appId, setSnapshot]);
}

export function CheckPhoneImageCover({
  image,
  alt,
  className,
  style,
  pendingLabel = "图片生成中…",
  children,
  overlay,
}: {
  image: CheckPhoneImageFields;
  alt: string;
  className?: string;
  style?: CSSProperties;
  pendingLabel?: string;
  children?: ReactNode;
  overlay?: ReactNode;
}) {
  const ready = Boolean(image.imageMediaRef);
  return (
    <div
      className={`${className || ""} cp-checkphone-image-cover${ready ? " cp-checkphone-image-cover--ready" : ""}`.trim()}
      style={style}
    >
      {ready ? (
        <ShownImage mediaRef={image.imageMediaRef} className="cp-checkphone-generated-image" alt={alt} loading="eager" />
      ) : children}
      {overlay}
      {!ready && image.imageGenerationStatus === "pending" ? (
        <div className="cp-checkphone-image-status" role="status">
          <span aria-hidden="true" />
          {pendingLabel}
        </div>
      ) : null}
    </div>
  );
}
