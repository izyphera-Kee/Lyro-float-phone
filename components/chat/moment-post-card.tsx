"use client";

import { postSpellings } from "@/lib/moment-spelling";
import { FaceDialog } from "./familiar-book";
import { neighborAvatar } from "./neighbor-avatar";

import { useState, useEffect, useCallback, useMemo, useRef } from "react";
import { createPortal } from "react-dom";
import type { MomentPost, MomentComment } from "@/lib/moments-types";
import { BilingualTextBlock, MediaImageWithPreview } from "@/components/chat/message-bubble";
import { MediaPreviewOverlay } from "@/components/chat/media-preview-overlay";
import {
    loadMomentComments,
    toggleMomentLike,
    loadMomentsConfig,
    updateMomentPost,
    updateMomentComment,
    correctMomentGuest,
    deleteMomentCommentThread,
} from "@/lib/moments-storage";
import { loadUserIdentities, resolveUserIdentity } from "@/lib/settings-storage";
import { loadCharacters } from "@/lib/character-storage";
import { resolveChatCharacterAvatar } from "@/lib/chat-storage";
import { loadChatScope, resolveChatAccountUserIdentity } from "@/lib/chat-scope-storage";
import { buildTwoLevelMomentThreads } from "@/lib/moments-comment-threading";
import { getChatImageFromIndexedDB } from "@/lib/chat-asset-storage";
import { splitBilingualText } from "@/lib/bilingual-text";
import { photoChoiceError, photoPlan } from "@/lib/moment-photo-policy";
import { retryMomentGeneratedPhoto } from "@/lib/generated-image-retry";
import { hasCharacterReferenceImage, hasUserReferenceImage } from "@/lib/image-generation-service";
import { GeneratedImageErrorDialog } from "./generated-image-error-dialog";
import { Bookmark, Trash2, MoreHorizontal, MapPin, Heart, MessageCircle, Pencil, Share2 } from "lucide-react";
import { ConfirmDialog } from "@/components/ui";
import { addMomentFavorite } from "@/lib/favorites-storage";
import { MomentShareDialog } from "./moment-share-dialog";

type Props = {
    post: MomentPost;
    onUpdate: () => void;
    onRequestDelete?: (postId: string) => void;
    onOpenCommentComposer?: (post: MomentPost) => void;
    onOpenReplyComposer?: (post: MomentPost, comment: MomentComment, replyName: string) => void;
    onOpenUserProfile?: (post: MomentPost) => void;
};

const DEFAULT_MOMENT_AVATAR_SRC = "/images/default-moment-avatar.png";

function MomentDefaultAvatar({ alt = "" }: { alt?: string }) {
    return <img src={DEFAULT_MOMENT_AVATAR_SRC} alt={alt} className="feed-default-avatar w-full h-full object-cover" />;
}

export function MomentPostCard({ post, onUpdate, onRequestDelete, onOpenCommentComposer, onOpenReplyComposer, onOpenUserProfile }: Props) {
    const [comments, setComments] = useState<MomentComment[]>(() => loadMomentComments(post.id));
    const [showPhotoPromptEditor, setShowPhotoPromptEditor] = useState(false);
    const [photoPromptDraft, setPhotoPromptDraft] = useState("");
    const [photoNoPeopleDraft, setPhotoNoPeopleDraft] = useState(false);
    const [photoRegenerating, setPhotoRegenerating] = useState(false);
    const characterId = post.authorType === "character" ? post.authorId : undefined;
    const [hasRef, setHasRef] = useState(false);
    const [hasUserRef, setHasUserRef] = useState(false);
    const [photoUseReferenceDraft, setPhotoUseReferenceDraft] = useState(post.photoUseReferenceImage === true);
    const [photoUseUserReferenceDraft, setPhotoUseUserReferenceDraft] = useState(post.photoUseUserReferenceImage === true);
    const [showFallbackPreview, setShowFallbackPreview] = useState(false);
    // photoRetryError 只用于提示词弹窗内的即时校验；生成失败改用一次性弹窗，不再挂红字
    const [photoRetryError, setPhotoRetryError] = useState("");
    const [photoFailureNotice, setPhotoFailureNotice] = useState("");
    const [showPostActions, setShowPostActions] = useState(false);
    const postActionsRef = useRef<HTMLDivElement>(null);
    const postActionsBtnRef = useRef<HTMLButtonElement>(null);
    const [editingPostOpen, setEditingPostOpen] = useState(false);
    const [postContentDraft, setPostContentDraft] = useState("");
    const [postPhotoDescDraft, setPostPhotoDescDraft] = useState("");
    const [postUseReferenceDraft, setPostUseReferenceDraft] = useState(false);
    const [postUseUserReferenceDraft, setPostUseUserReferenceDraft] = useState(false);
    const [postLocationDraft, setPostLocationDraft] = useState("");
    const [faceId, setFaceId] = useState("");
    const avatarAction = (m:MomentComment) => m.face && !currentChatAccountId ? {
        role:"button", tabIndex:0, "aria-label":"查看"+m.authorName+"的熟人小记",
        onClick:(e:React.MouseEvent)=>{e.stopPropagation();setFaceId(m.authorId)},
        onKeyDown:(e:React.KeyboardEvent)=>{
            if(e.key==="Enter" || e.key===" "){e.preventDefault();e.stopPropagation();setFaceId(m.authorId)}
        },
    } : {};
    const [editingComment, setEditingComment] = useState<MomentComment | null>(null);
    const [guestName, setGuestName] = useState("");
    const [commentDraft, setCommentDraft] = useState("");
    const [deleteCommentTarget, setDeleteCommentTarget] = useState<MomentComment | null>(null);
    const [favoriteNotice, setFavoriteNotice] = useState("");
    const [showShareDialog, setShowShareDialog] = useState(false);

    // Resolve asset:// photo URLs from IndexedDB
    const [resolvedPhotoUrl, setResolvedPhotoUrl] = useState<string | null>(null);
    useEffect(() => {
        let cancelled = false;

        if (!post.photoUrl) {
            setResolvedPhotoUrl(null);
            return;
        }

        if (post.photoUrl.startsWith("asset://")) {
            const assetId = post.photoUrl.slice(8);
            getChatImageFromIndexedDB(assetId).then(url => {
                if (cancelled) return;
                setResolvedPhotoUrl(url || null);
            });
        } else {
            setResolvedPhotoUrl(post.photoUrl);
        }

        return () => {
            cancelled = true;
        };
    }, [post.photoUrl]);

    // 如果落库状态为 pending 但实际并没有任何异步任务在跑（比如被刷新/大退杀掉了），
    // 且帖子本身已有正常 photoUrl，将残留的 pending 复位，防止变成僵尸任务。
    useEffect(() => {
        if (post.photoUrl && post.photoGenerationStatus === "pending" && !photoRegenerating) {
            updateMomentPost(post.id, { photoGenerationStatus: "generated" });
        }
    }, [post.id, post.photoUrl, post.photoGenerationStatus, photoRegenerating]);

    const chars = loadCharacters();
    // 朋友圈中的用户头像与主页、消息列表共用同一份用户资料头像。
    const userIdentity = resolveChatAccountUserIdentity(post.chatAccountId);

    const guestLabel = useMemo(() => {
        if (!comments.some(c=>c.authorType==="npc") && !post.likes.some(l=>l.authorType==="npc")) return (_id:string, name:string)=>name;
        const names = postSpellings(post, chars);
        const confirmed = new Set([...comments,...post.likes].filter(r=>r.authorType==="npc" && r.confirmedName).map(r=>r.authorName));
        const labels = new Map<string,string>();
        for (const row of [...comments,...post.likes]) {
            if (row.authorType!=="npc" || !row.authorName) continue;
            const name = row.authorName;
            const label = row.chatAccountId || confirmed.has(name) ? name : names.spelling(name);
            labels.set(row.authorId,label);
            labels.set(name,label);
        }
        return (id:string, name:string)=>labels.get(id) || labels.get(name) || name;
    }, [post,comments,chars]);

    const getCharName = (charId: string): string => {
        return chars.find(c => c.id === charId)?.name ?? "未知";
    };

    const getCharAvatar = (charId: string): string | null => {
        return resolveChatCharacterAvatar(chars.find(c => c.id === charId)) || null;
    };

    const getAuthorName = (authorType: "user" | "character" | "npc", authorId: string, authorName?: string, chatAccountId?: string): string => {
        if (authorType === "npc") return guestLabel(authorId,authorName || "访客");
        return authorType === "user" ? (resolveChatAccountUserIdentity(chatAccountId)?.name ?? userIdentity?.name ?? "我") : getCharName(authorId);
    };

    const commentById = useMemo(()=>new Map(comments.map(c=>[c.id,c])),[comments]);
    const replyLabel = (row: MomentComment) => {
        const parent = row.replyToCommentId && commentById.get(row.replyToCommentId);
        if (parent) return getAuthorName(parent.authorType,parent.authorId,parent.authorName,parent.chatAccountId);
        return row.replyToAuthorId
            ? getAuthorName(row.replyToAuthorType || "character",row.replyToAuthorId,row.replyToAuthorName)
            : null;
    };

    const getAuthorAvatar = (authorType: "user" | "character" | "npc", authorId: string, chatAccountId?: string, nickname?: string): string | null => {
        if (authorType === "npc") return neighborAvatar(guestLabel(authorId,nickname || authorId));
        return authorType === "user" ? (resolveChatAccountUserIdentity(chatAccountId)?.avatarUrl ?? userIdentity?.avatarUrl ?? null) : getCharAvatar(authorId);
    };

    const authorName = getAuthorName(post.authorType, post.authorId);
    const authorAvatar = getAuthorAvatar(post.authorType, post.authorId);

    // Time formatting
    const timeAgo = formatTimeAgo(post.createdAt);

    // Like handling
    const currentChatAccountId = loadChatScope().chatAccountId || undefined;
    const isLikedByUser = post.likes.some(l => l.authorType === "user" && (l.chatAccountId || undefined) === currentChatAccountId);
    const momentsConfig = loadMomentsConfig();
    const defaultTranslationExpanded = momentsConfig.collapseBilingualTranslation === true ? false : true;

    const handleLike = () => {
        toggleMomentLike(post.id, "user", "user", currentChatAccountId);
        onUpdate();
    };

    const handleToggleComment = () => {
        onOpenCommentComposer?.(post);
    };

    const handleReply = (comment: MomentComment) => {
        const name = getAuthorName(comment.authorType, comment.authorId, comment.authorName, comment.chatAccountId);
        onOpenReplyComposer?.(post, comment, name);
    };

    const handleCommentPress = (comment: MomentComment, event: React.MouseEvent<HTMLElement>) => {
        const target = event.target as HTMLElement | null;
        if (target?.closest("button, a, input, textarea")) return;
        handleReply(comment);
    };

    const handleDelete = () => {
        if (onRequestDelete) {
            onRequestDelete(post.id);
        }
    };

    const dispatchMomentsUpdated = () => {
        if (typeof window !== "undefined") {
            window.dispatchEvent(new CustomEvent("moments-updated"));
        }
    };

    const openPostEditor = () => {
        setPostContentDraft(post.content);
        setPostPhotoDescDraft(post.photoDescription || "");
        setPostUseReferenceDraft(post.photoUseReferenceImage === true);
        setPostUseUserReferenceDraft(post.photoUseUserReferenceImage === true);
        setPostLocationDraft(post.location || "");
        setShowPostActions(false);
        setEditingPostOpen(true);
    };

    const handlePostEditSave = () => {
        const content = postContentDraft.trim();
        if (!content) return;
        const photoDescription = postPhotoDescDraft.trim();
        updateMomentPost(post.id, {
            content,
            photoDescription: photoDescription || undefined,
            photoUseReferenceImage: photoDescription ? postUseReferenceDraft : false,
            photoUseUserReferenceImage: photoDescription ? postUseUserReferenceDraft : false,
            location: postLocationDraft.trim() || undefined,
        });
        setEditingPostOpen(false);
        onUpdate();
        dispatchMomentsUpdated();
    };

    const openCommentEditor = (comment: MomentComment) => {
        setEditingComment(comment);
        setGuestName(comment.authorType==="npc" ? guestLabel(comment.authorId,comment.authorName || "") : "");
        setCommentDraft(comment.content);
    };

    const handleCommentEditSave = () => {
        if (!editingComment) return;
        const content = commentDraft.trim();
        if (!content) return;
        if (editingComment.authorType==="npc"
            && (guestName.trim()!==editingComment.authorName || guestName.trim()!==guestLabel(editingComment.authorId,editingComment.authorName || ""))
            && !correctMomentGuest(editingComment.id,guestName)) {
            window.alert("请检查署名是否为空、过长或与圈内另一位熟人重名。");
            return;
        }
        if (content!==editingComment.content) updateMomentComment(editingComment.id, { content });
        setEditingComment(null);
        setCommentDraft("");
        setComments(loadMomentComments(post.id));
        onUpdate();
        dispatchMomentsUpdated();
    };

    const getCommentDescendantCount = (commentId: string): number => {
        const deleteIds = new Set<string>([commentId]);
        let changed = true;
        while (changed) {
            changed = false;
            for (const comment of comments) {
                if (comment.replyToCommentId && deleteIds.has(comment.replyToCommentId) && !deleteIds.has(comment.id)) {
                    deleteIds.add(comment.id);
                    changed = true;
                }
            }
        }
        return Math.max(0, deleteIds.size - 1);
    };

    const handleConfirmCommentDelete = () => {
        if (!deleteCommentTarget) return;
        deleteMomentCommentThread(deleteCommentTarget.id);
        setDeleteCommentTarget(null);
        setComments(loadMomentComments(post.id));
        onUpdate();
        dispatchMomentsUpdated();
    };

    // 点击菜单外部收起「更多操作」。这里不能用 portal 到 body 的透明遮罩层：
    // 手机壳 .phone-shell 是 isolate 层叠上下文，菜单被关在里面，body 上的遮罩
    // 会盖住菜单，点击只会落在遮罩上（菜单收起、按钮不触发）。
    useEffect(() => {
        if (!showPostActions) return;
        const handlePointerDown = (event: PointerEvent) => {
            const target = event.target as Node | null;
            if (!target) return;
            if (postActionsRef.current?.contains(target)) return;
            if (postActionsBtnRef.current?.contains(target)) return;
            setShowPostActions(false);
        };
        document.addEventListener("pointerdown", handlePointerDown, true);
        return () => document.removeEventListener("pointerdown", handlePointerDown, true);
    }, [showPostActions]);

    // Refresh comments when moments update
    useEffect(() => {
        const handler = () => setComments(loadMomentComments(post.id));
        window.addEventListener("moments-updated", handler);
        return () => window.removeEventListener("moments-updated", handler);
    }, [post.id]);

    // Liked names list
    const likeNames = post.likes.map(l => getAuthorName(l.authorType, l.authorId, l.authorName, l.chatAccountId));
    const commentThreads = useMemo(() => buildTwoLevelMomentThreads(comments), [comments]);
    const fallbackPhotoDescription = post.photoDescription && !post.photoUrl
        ? post.photoDescription
        : null;
    const canRetryPhoto = Boolean(fallbackPhotoDescription) && post.photoGenerationStatus !== "pending" && !photoRegenerating;
    const photoIdentityId = showPhotoPromptEditor && (post.userIdentityId || loadChatScope().userIdentityId);
    const photoIdentity = showPhotoPromptEditor && (photoIdentityId
        ? loadUserIdentities().find(item => item.id === photoIdentityId)
        : resolveUserIdentity(characterId, "moments"));
    const canRegeneratePhoto = Boolean(resolvedPhotoUrl)
        && Boolean(post.photoUrl)
        && Boolean(post.photoDescription?.trim());
    const openPhotoPromptEditor = useCallback(() => {
        const latestHasRef = hasCharacterReferenceImage(characterId);
        const latestHasUserRef = hasUserReferenceImage(characterId, "moments", post.userIdentityId);
        setHasRef(latestHasRef);
        setHasUserRef(latestHasUserRef);
        const description = post.photoDescription?.trim() || "";
        const identityId=post.userIdentityId || loadChatScope().userIdentityId;
        const identity=identityId ? loadUserIdentities().find(item=>item.id===identityId) : resolveUserIdentity(characterId,"moments");
        const plan=photoPlan(description,characterId ? authorName : undefined,identity?.name);
        const user=post.photoUseUserReferenceImage===true;
        const character=!!characterId && (post.photoUseReferenceImage===true || (!user && (plan.character || plan.suggestOwner)));
        const empty=!character && !user && (plan.noPeople || (post.photoNoPeople===true &&
            photoPlan(description,authorName,identity?.name,"无人空景").noPeople));
        setPhotoPromptDraft(description);
        setPhotoNoPeopleDraft(empty);
        setPhotoUseReferenceDraft(character);
        setPhotoUseUserReferenceDraft(user);
        setPhotoRetryError("");
        setShowPhotoPromptEditor(true);
    }, [authorName, characterId, post.userIdentityId, post.photoDescription, post.photoUseReferenceImage, post.photoUseUserReferenceImage, post.photoNoPeople]);
    const handleRegeneratePhotoWithPrompt = useCallback(() => {
        const nextDescription = photoPromptDraft.trim();
        if (!nextDescription) {
            setPhotoRetryError("提示词不能为空");
            return;
        }
        const problem=photoChoiceError(nextDescription,{
            character:photoUseReferenceDraft,user:photoUseUserReferenceDraft,noPeople:photoNoPeopleDraft,
        },characterId ? authorName : undefined,photoIdentity ? photoIdentity.name : undefined);
        if (problem) {setPhotoRetryError(problem);return;}
        if ((photoUseReferenceDraft && !hasRef) || (photoUseUserReferenceDraft && !hasUserRef)) {
            setPhotoRetryError("请先配置并启用对应的参考图。");
            return;
        }
        setShowPhotoPromptEditor(false);
        setPhotoRegenerating(true);
        setPhotoRetryError("");
        retryMomentGeneratedPhoto(post, nextDescription, photoUseReferenceDraft, photoUseUserReferenceDraft, photoNoPeopleDraft)
            .then(async (updated) => {
                if (updated?.photoUrl?.startsWith("asset://")) {
                    const assetId = updated.photoUrl.slice(8);
                    try {
                        const url = await getChatImageFromIndexedDB(assetId);
                        if (url) {
                            const img = new Image();
                            img.src = url;
                            if ("decode" in img) await img.decode().catch(() => {});
                        }
                    } catch {
                        // ignore predecode error
                    }
                }
                onUpdate();
            })
            .catch(error => {
                setPhotoFailureNotice(error instanceof Error ? error.message : String(error));
            })
            .finally(() => {
                setPhotoRegenerating(false);
            });
    }, [authorName, photoIdentity, hasRef, hasUserRef, characterId, onUpdate, photoPromptDraft, photoUseReferenceDraft, photoUseUserReferenceDraft, photoNoPeopleDraft, post]);

    const favoritePost = useCallback(async (imageOnly = false) => {
        try {
            await addMomentFavorite({ post, imageOnly });
            setFavoriteNotice(imageOnly ? "已收藏图片" : "已收藏动态");
        } catch (error) {
            setFavoriteNotice(error instanceof Error ? error.message : "收藏失败");
        }
        window.setTimeout(() => setFavoriteNotice(""), 1600);
    }, [post]);

    return (
        <div data-moment-post-id={post.id} className="feed-post relative border-b-[2.5px] border-[var(--c-card-border)] pb-5 mb-5 w-full bg-transparent px-4 pt-2">
            {/* Header row: avatar + name */}
            <div className="feed-post-header flex items-center gap-3 mb-3">
                <div
                    className="feed-post-author-avatar w-[40px] h-[40px] rounded-full shrink-0 bg-[var(--c-input)] overflow-hidden flex items-center justify-center"
                    role={post.authorType === "user" && onOpenUserProfile ? "button" : undefined}
                    tabIndex={post.authorType === "user" && onOpenUserProfile ? 0 : undefined}
                    aria-label={post.authorType === "user" && onOpenUserProfile ? "打开用户个人朋友圈" : undefined}
                    onClick={() => { if (post.authorType === "user") onOpenUserProfile?.(post); }}
                    onKeyDown={event => { if (post.authorType === "user" && (event.key === "Enter" || event.key === " ")) { event.preventDefault(); onOpenUserProfile?.(post); } }}
                >
                    {authorAvatar ? (
                        <img src={authorAvatar} alt="" className="feed-post-author-avatar-image w-full h-full object-cover" />
                    ) : (
                        <MomentDefaultAvatar />
                    )}
                </div>
                <div className="feed-post-author flex-1 flex items-center gap-1">
                    <span className="feed-post-author-name ts-16 font-medium text-[var(--c-text-title)]">{authorName}</span>
                </div>
                <button
                    ref={postActionsBtnRef}
                    className="feed-post-more-btn p-1 text-[var(--c-icon)] opacity-70"
                    type="button"
                    aria-label="更多操作"
                    title="更多操作"
                    onClick={(event) => {
                        event.stopPropagation();
                        setShowPostActions(prev => !prev);
                    }}
                >
                    <MoreHorizontal size={18} strokeWidth={1.75} />
                </button>
                {showPostActions && (
                    <div ref={postActionsRef} className="feed-post-action-menu" onClick={event => event.stopPropagation()}>
                        <button type="button" onClick={() => { setShowPostActions(false); void favoritePost(); }}>
                            <Bookmark size={14} strokeWidth={1.75} />
                            <span>收藏动态</span>
                        </button>
                        <button type="button" onClick={openPostEditor}>
                            <Pencil size={14} strokeWidth={1.75} />
                            <span>编辑动态</span>
                        </button>
                        {onRequestDelete && (
                            <button
                                type="button"
                                data-danger="true"
                                onClick={() => {
                                    setShowPostActions(false);
                                    handleDelete();
                                }}
                            >
                                <Trash2 size={14} strokeWidth={1.75} />
                                <span>删除动态</span>
                            </button>
                        )}
                    </div>
                )}
            </div>

            {/* Text content */}
            <div className="feed-post-content ts-16 leading-[1.75] text-[var(--c-text-title)] whitespace-pre-wrap break-words mb-3 w-full">
                <BilingualTextBlock
                    text={post.content}
                    mode="plain"
                    defaultExpanded={defaultTranslationExpanded}
                />
            </div>

            {/* Location */}
            {post.location && (
                <div className="feed-post-location mb-3 text-[var(--c-icon)] opacity-80 flex items-center ts-12">
                    <MapPin size={12} strokeWidth={1.75} className="mr-1" />
                    {post.location}
                </div>
            )}

            {/* Photo area —— 四块内容全无时整个容器不渲染：空壳会照样吃掉自己的下边距
                （flex 容器不会自塌陷），无配图的帖子正文和时间行之间就凭空多出一截，看着像空了一行。
                间距用 mb-3 与卡片其余部分（头像行/正文/位置）对齐，media 原本的 mb-5 是全卡唯一的孤例。 */}
            {(resolvedPhotoUrl || fallbackPhotoDescription) && (
            <div className="feed-post-media mb-3 w-full flex flex-col gap-2">
                {resolvedPhotoUrl && (
                    <MediaImageWithPreview
                        url={resolvedPhotoUrl}
                        title=""
                        filename={`moment-${post.id}.png`}
                        onError={() => {
                            setResolvedPhotoUrl(null);
                        }}
                        onRegenerate={canRegeneratePhoto ? openPhotoPromptEditor : undefined}
                        regenerating={photoRegenerating}
                        onFavorite={() => favoritePost(true)}
                    />
                )}
                {resolvedPhotoUrl && post.photoDescription && post.photoGenerationStatus === "generated" && (
                    <p className="ts-12 text-[var(--c-icon)]">
                        {post.photoGenerationUsedReference === undefined ? "旧图未记录是否发送参考图"
                            : post.photoGenerationUsedReference ? "本次已发送参考图" : "本次未发送参考图"}
                    </p>
                )}
                {resolvedPhotoUrl && photoRegenerating && (
                    <div className="ts-12 text-[var(--c-icon)] opacity-80">图片重新生成中…</div>
                )}
                {fallbackPhotoDescription && (
                    <div className="feed-post-photo-retry-stack">
                        <div className="feed-post-photo-retry-row">
                            <div
                                className="feed-post-photo-description ts-13 italic leading-[1.8] opacity-80 text-[var(--c-text)] px-4 py-3 block w-full"
                                style={{ background: "color-mix(in srgb, var(--c-text) 10%, transparent)", borderRadius: 0, cursor: canRetryPhoto ? "pointer" : undefined }}
                                onClick={canRetryPhoto ? (e => { e.stopPropagation(); setShowFallbackPreview(true); }) : undefined}
                            >
                                <MomentInlineBilingualText text={fallbackPhotoDescription} defaultExpanded={defaultTranslationExpanded} />
                            </div>
                        </div>
                        {canRetryPhoto && post.photoGenerationStatus !== "pending" && (
                            <div className="flex items-center gap-3 ts-12 text-[var(--c-text)]">
                                <span className="flex-1 opacity-80">{post.photoGenerationError?.includes("参考图") ? post.photoGenerationError : "文字预览"}</span>
                                <button type="button" className="ui-btn ui-btn-ghost" onClick={openPhotoPromptEditor}>生成图片</button>
                            </div>
                        )}
                        {post.photoGenerationStatus === "pending" && (
                            <div className="ts-12 text-[var(--c-icon)] opacity-80">图片生成中…</div>
                        )}
                    </div>
                )}
            </div>
            )}
            {showFallbackPreview && fallbackPhotoDescription && (
                <MediaPreviewOverlay
                    description={fallbackPhotoDescription}
                    onFavorite={() => favoritePost(true)}
                    onRegenerate={canRetryPhoto ? () => { setShowFallbackPreview(false); openPhotoPromptEditor(); } : undefined}
                    regenerating={photoRegenerating}
                    onClose={() => setShowFallbackPreview(false)}
                />
            )}
            {showPhotoPromptEditor && typeof document !== "undefined" && createPortal(
                <div className="modal-overlay" data-ui="modal" onClick={() => setShowPhotoPromptEditor(false)}>
                    <div className="modal-dialog feed-post-photo-prompt-dialog" data-ui="modal-dialog" onClick={e => e.stopPropagation()}>
                        <div className="modal-header" data-ui="modal-header">
                            <h3 className="modal-title">{post.photoUrl ? "重新生成图片" : "生成图片"}</h3>
                        </div>
                        <div className="modal-body feed-post-photo-prompt-body" data-ui="modal-body">
                            <textarea
                                className="ui-textarea feed-post-photo-prompt-textarea"
                                value={photoPromptDraft}
                                onChange={e => {setPhotoPromptDraft(e.target.value);setPhotoRetryError("");}}
                                placeholder="输入图片提示词"
                                disabled={photoRegenerating}
                            />
                            <label className="chat-generated-image-prompt-check">
                                <input type="checkbox" checked={photoNoPeopleDraft}
                                    disabled={photoRegenerating}
                                    onChange={event => {
                                        setPhotoRetryError("");
                                        setPhotoNoPeopleDraft(event.target.checked);
                                        if (event.target.checked) {
                                            setPhotoUseReferenceDraft(false);
                                            setPhotoUseUserReferenceDraft(false);
                                        }
                                    }}/>
                                <span>无人空景</span>
                            </label>
                            {hasRef || photoUseReferenceDraft ? (
                                <label className="chat-generated-image-prompt-check">
                                    <input
                                        type="checkbox"
                                        checked={photoUseReferenceDraft}
                                        disabled={photoRegenerating || photoNoPeopleDraft}
                                        onChange={e => {setPhotoUseReferenceDraft(e.target.checked);setPhotoRetryError("");}}
                                    />
                                    <span>使用角色参考图（{authorName}）{!hasRef && " · 未配置"}</span>
                                </label>
                            ) : (
                                <div className="chat-generated-image-prompt-empty-hint">该角色未配置参考图</div>
                            )}
                            {hasUserRef || photoUseUserReferenceDraft ? (
                                <label className="chat-generated-image-prompt-check">
                                    <input
                                        type="checkbox"
                                        checked={photoUseUserReferenceDraft}
                                        disabled={photoRegenerating || photoNoPeopleDraft}
                                        onChange={e => {setPhotoUseUserReferenceDraft(e.target.checked);setPhotoRetryError("");}}
                                    />
                                    <span>使用用户参考图（{photoIdentity ? photoIdentity.name : "我"}）{!hasUserRef && " · 未配置或未启用"}</span>
                                </label>
                            ) : (
                                <div className="chat-generated-image-prompt-empty-hint">当前用户身份未配置参考图</div>
                            )}
                            {photoRetryError && <div className="feed-post-photo-retry-error">{photoRetryError}</div>}
                        </div>
                        <div className="modal-footer" data-ui="modal-footer">
                            <button className="ui-btn ui-btn-ghost" onClick={() => setShowPhotoPromptEditor(false)}>取消</button>
                            <button
                                className="ui-btn ui-btn-action"
                                disabled={photoRegenerating || !photoPromptDraft.trim() || !(photoUseReferenceDraft || photoUseUserReferenceDraft || photoNoPeopleDraft)}
                                onClick={handleRegeneratePhotoWithPrompt}
                            >
                                {photoNoPeopleDraft ? "生成空景" : photoUseReferenceDraft || photoUseUserReferenceDraft ? "带参考图生成" : "请选择出镜人物"}
                            </button>
                        </div>
                    </div>
                </div>,
                document.body,
            )}

            {photoFailureNotice && (
                <GeneratedImageErrorDialog
                    message={photoFailureNotice}
                    onClose={() => setPhotoFailureNotice("")}
                />
            )}

            {editingPostOpen && typeof document !== "undefined" && createPortal(
                <div className="modal-overlay" data-ui="modal" onClick={() => setEditingPostOpen(false)}>
                    <div className="modal-dialog feed-post-edit-dialog" data-ui="modal-dialog" onClick={e => e.stopPropagation()}>
                        <div className="modal-header" data-ui="modal-header">
                            <h3 className="modal-title">编辑动态</h3>
                        </div>
                        <div className="modal-body feed-post-edit-body" data-ui="modal-body">
                            <label className="feed-post-edit-field">
                                <span>正文</span>
                                <textarea
                                    className="ui-textarea feed-post-edit-textarea"
                                    value={postContentDraft}
                                    onChange={e => setPostContentDraft(e.target.value)}
                                    placeholder="输入动态正文"
                                />
                            </label>
                            <label className="feed-post-edit-field">
                                <span>图片描述</span>
                                <textarea
                                    className="ui-textarea feed-post-edit-textarea feed-post-edit-textarea-small"
                                    value={postPhotoDescDraft}
                                    onChange={e => setPostPhotoDescDraft(e.target.value)}
                                    placeholder="不需要图片描述时留空"
                                />
                            </label>
                            <label className="feed-post-edit-check">
                                <input
                                    type="checkbox"
                                    checked={postUseReferenceDraft}
                                    disabled={!postPhotoDescDraft.trim()}
                                    onChange={e => setPostUseReferenceDraft(e.target.checked)}
                                />
                                <span>图片使用角色参考图</span>
                            </label>
                            <label className="feed-post-edit-check">
                                <input
                                    type="checkbox"
                                    checked={postUseUserReferenceDraft}
                                    disabled={!postPhotoDescDraft.trim() || !hasUserReferenceImage(characterId, "moments", post.userIdentityId)}
                                    onChange={e => setPostUseUserReferenceDraft(e.target.checked)}
                                />
                                <span>允许使用用户参考图（由图片描述判断是否出镜）</span>
                            </label>
                            <label className="feed-post-edit-field">
                                <span>地点</span>
                                <input
                                    className="ui-input feed-post-edit-input"
                                    value={postLocationDraft}
                                    onChange={e => setPostLocationDraft(e.target.value)}
                                    placeholder="不显示地点时留空"
                                />
                            </label>
                        </div>
                        <div className="modal-footer" data-ui="modal-footer">
                            <button className="ui-btn ui-btn-ghost" onClick={() => setEditingPostOpen(false)}>取消</button>
                            <button className="ui-btn ui-btn-action" disabled={!postContentDraft.trim()} onClick={handlePostEditSave}>保存</button>
                        </div>
                    </div>
                </div>,
                document.body,
            )}

            {faceId && typeof document !== "undefined" && createPortal(
                <FaceDialog owner={post.authorType==="user"?"user":post.authorId} identity={post.userIdentityId}
                    id={faceId} close={()=>setFaceId("")}/>,document.body)}
            {editingComment && typeof document !== "undefined" && createPortal(
                <div className="modal-overlay" data-ui="modal" onClick={() => setEditingComment(null)}>
                    <div className="modal-dialog feed-post-edit-dialog" data-ui="modal-dialog" onClick={e => e.stopPropagation()}>
                        <div className="modal-header" data-ui="modal-header">
                            <h3 className="modal-title">编辑评论</h3>
                        </div>
                        <div className="modal-body feed-post-edit-body" data-ui="modal-body">
                            {editingComment.authorType==="npc" && <label className="feed-post-edit-field">
                                <span>评论署名</span>
                                <input className="ui-input" maxLength={24} value={guestName} onChange={e=>setGuestName(e.target.value)} />
                                <small>{editingComment.face ? "同步更正本圈这位熟人的署名和回复称呼" : "同步更正本条动态里关联的署名和回复称呼"}</small>
                            </label>}
                            <label className="feed-post-edit-field">
                                <span>评论内容</span>
                                <textarea
                                    className="ui-textarea feed-post-edit-textarea feed-post-edit-textarea-small"
                                    value={commentDraft}
                                    onChange={e => setCommentDraft(e.target.value)}
                                    placeholder="输入评论内容"
                                />
                            </label>
                        </div>
                        <div className="modal-footer" data-ui="modal-footer">
                            <button
                                className="ui-btn ui-btn-ghost"
                                onClick={() => {
                                    setEditingComment(null);
                                    setCommentDraft("");
                                }}
                            >
                                取消
                            </button>
                            <button className="ui-btn ui-btn-action" disabled={!commentDraft.trim()} onClick={handleCommentEditSave}>保存</button>
                        </div>
                    </div>
                </div>,
                document.body,
            )}

            {deleteCommentTarget && (
                <ConfirmDialog
                    title="删除这条评论？"
                    message={(() => {
                        const descendantCount = getCommentDescendantCount(deleteCommentTarget.id);
                        return descendantCount > 0
                            ? `这条评论下还有 ${descendantCount} 条回复，删除后会一并删除。`
                            : "删除后无法恢复。";
                    })()}
                    icon={Trash2}
                    variant="danger"
                    confirmLabel="删除"
                    cancelLabel="取消"
                    onConfirm={handleConfirmCommentDelete}
                    onCancel={() => setDeleteCommentTarget(null)}
                />
            )}

            {/* Timestamp + action buttons */}
            <div className="feed-post-action-row flex items-center justify-between mt-4 mb-3">
                <span className="feed-post-time ts-13 text-[var(--c-icon)]">{timeAgo}</span>
                <div className="feed-post-actions flex gap-4">
                    <button
                        onClick={handleLike}
                        className="feed-post-like-btn border-none p-0 w-[19px] h-[19px] cursor-pointer flex items-center justify-center transition-transform hover:scale-105 active:scale-95 bg-none shrink-0"
                    >
                        {isLikedByUser ? (
                            <Heart size={17} strokeWidth={1.75} fill="currentColor" className="text-[var(--c-icon)]" />
                        ) : (
                            <Heart size={17} strokeWidth={1.75} className="text-[var(--c-icon)]" />
                        )}
                    </button>
                    <button onClick={handleToggleComment} className="feed-post-comment-btn bg-none border-none p-0 cursor-pointer flex items-center transition-transform hover:scale-105 active:scale-95">
                        <MessageCircle size={16} strokeWidth={1.75} className="text-[var(--c-icon)]" />
                    </button>
                    <button type="button" aria-label="分享朋友圈" title="分享到私聊"
                        onClick={() => setShowShareDialog(true)}
                        className="feed-post-share-btn bg-none border-none p-0 cursor-pointer flex items-center transition-transform hover:scale-105 active:scale-95">
                        <Share2 size={16} strokeWidth={1.75} className="text-[var(--c-icon)]" />
                    </button>
                    <button onClick={handleDelete} className="feed-post-delete-btn bg-none border-none p-0 cursor-pointer flex items-center transition-transform hover:scale-105 active:scale-95">
                        <Trash2 size={16} strokeWidth={1.75} className="text-[var(--c-icon)]" />
                    </button>
                </div>
            </div>

            {/* Likes + Comments section */}
            {(likeNames.length > 0 || comments.length > 0) && (
                <div className="feed-feedback-section w-full flex flex-col gap-2 mb-3 mt-1">
                    {/* Likes row */}
                    {likeNames.length > 0 && (
                        <div className="feed-like-summary flex items-start gap-1 ts-15 leading-[1.55] text-[var(--c-text-title)]">
                            <span className="feed-like-summary-icon shrink-0 mt-[4px] mr-1 text-[var(--c-icon)] opacity-80">
                                <Heart size={15} strokeWidth={1.75} />
                            </span>
                            <span className="feed-like-summary-text opacity-90">
                                {likeNames.join("、")}{likeNames.length > 0 ? " 赞了" : ""}
                            </span>
                        </div>
                    )}

                    {/* Comments list */}
                    {comments.length > 0 && (
                        <div className="feed-comments flex flex-col gap-1 w-full mt-1">
                            {commentThreads.map(({ root, replies }) => {
                                const rootName = getAuthorName(root.authorType, root.authorId, root.authorName, root.chatAccountId);
                                const rootAvatar = getAuthorAvatar(root.authorType, root.authorId, root.chatAccountId, root.authorName);
                                const rootReplyName = replyLabel(root);

                                return (
                                    <div key={root.id} className="feed-comment feed-comment-root w-full">
                                        <div
                                            className="feed-comment-row flex items-start gap-2 cursor-pointer"
                                            onClick={(event) => handleCommentPress(root, event)}
                                        >
                                            <div
                                                {...avatarAction(root)} className="feed-comment-avatar feed-comment-avatar-root w-[32px] h-[32px] rounded-full shrink-0 bg-[var(--c-input)] overflow-hidden flex items-center justify-center"
                                            >
                                                {rootAvatar ? (
                                                    <img src={rootAvatar} alt="" className="feed-comment-avatar-image w-full h-full object-cover" />
                                                ) : (
                                                    <MomentDefaultAvatar />
                                                )}
                                            </div>
                                            <div className="feed-comment-content min-w-0 flex-1 ts-14 leading-[1.8] break-words">
                                                <div className="feed-comment-main flex flex-col gap-[1px]">
                                                    <div className="feed-comment-author text-[var(--c-text)] opacity-70">{rootName}</div>
                                                    <div className="feed-comment-body ts-15 leading-[1.55] text-[var(--c-text-title)]">
                                                        {rootReplyName && (
                                                            <>
                                                                <span className="feed-comment-reply-prefix">回复 </span>
                                                                <span className="feed-comment-reply-target ts-14 font-normal text-[var(--c-text)] opacity-70">{rootReplyName}</span>
                                                                <span className="feed-comment-reply-colon">：</span>
                                                            </>
                                                        )}
                                                        <MomentInlineBilingualText
                                                            text={root.content}
                                                            defaultExpanded={defaultTranslationExpanded}
                                                            textColor="var(--c-text-title)"
                                                            translationColor="var(--c-text-title)"
                                                        />
                                                    </div>
                                                </div>
                                                <div className="feed-comment-meta flex items-center gap-0 mt-[2px] ts-13 text-[var(--c-icon)] w-full">
                                                    <span className="feed-comment-time whitespace-nowrap mr-4">{formatTimeAgo(root.createdAt)}</span>
                                                    <button
                                                        type="button"
                                                        title="回复"
                                                        aria-label="回复评论"
                                                        onClick={(e) => {
                                                            e.stopPropagation();
                                                            handleReply(root);
                                                        }}
                                                        className="feed-comment-reply-btn"
                                                    >
                                                        回复
                                                    </button>
                                                    <div className="ml-auto flex items-center gap-1 -mr-[6px]">
                                                        <button
                                                            type="button"
                                                            title="编辑"
                                                            aria-label="编辑评论"
                                                            onClick={(e) => {
                                                                e.stopPropagation();
                                                                openCommentEditor(root);
                                                            }}
                                                            className="feed-comment-icon-button"
                                                        >
                                                            <Pencil size={13} strokeWidth={1.75} />
                                                        </button>
                                                        <button
                                                            type="button"
                                                            title="删除"
                                                            aria-label="删除评论"
                                                            onClick={(e) => {
                                                                e.stopPropagation();
                                                                setDeleteCommentTarget(root);
                                                            }}
                                                            className="feed-comment-icon-button"
                                                        >
                                                            <Trash2 size={13} strokeWidth={1.75} />
                                                        </button>
                                                    </div>
                                                </div>
                                            </div>
                                        </div>
                                        {replies.length > 0 && (
                                            <div className="feed-comment-replies flex flex-col gap-1 w-full mt-1 pl-[40px]">
                                                {replies.map((reply) => {
                                                    const replyName = getAuthorName(reply.authorType, reply.authorId, reply.authorName, reply.chatAccountId);
                                                    const replyAvatar = getAuthorAvatar(reply.authorType, reply.authorId, reply.chatAccountId, reply.authorName);
                                                    const replyTargetName = replyLabel(reply);
                                                    return (
                                                        <div
                                                            key={reply.id}
                                                            className="feed-comment feed-comment-child flex items-start gap-2 cursor-pointer"
                                                            onClick={(event) => handleCommentPress(reply, event)}
                                                        >
                                                            <div
                                                                {...avatarAction(reply)} className="feed-comment-avatar feed-comment-avatar-child w-[22px] h-[22px] rounded-full shrink-0 bg-[var(--c-input)] overflow-hidden flex items-center justify-center mt-[2px]"
                                                            >
                                                                {replyAvatar ? (
                                                                    <img src={replyAvatar} alt="" className="feed-comment-avatar-image w-full h-full object-cover" />
                                                                ) : (
                                                                    <MomentDefaultAvatar />
                                                                )}
                                                            </div>
                                                            <div className="feed-comment-content min-w-0 flex-1 ts-14 leading-[1.8] break-words">
                                                                <div className="feed-comment-main flex flex-col gap-[1px]">
                                                                    <div className="feed-comment-author text-[var(--c-text)] opacity-70">{replyName}</div>
                                                                    <div className="feed-comment-body ts-15 leading-[1.55] text-[var(--c-text-title)]">
                                                                        {replyTargetName && (
                                                                            <>
                                                                                <span className="feed-comment-reply-prefix">回复 </span>
                                                                                <span className="feed-comment-reply-target ts-14 font-normal text-[var(--c-text)] opacity-70">{replyTargetName}</span>
                                                                                <span className="feed-comment-reply-colon">：</span>
                                                                            </>
                                                                        )}
                                                                        <MomentInlineBilingualText
                                                                            text={reply.content}
                                                                            defaultExpanded={defaultTranslationExpanded}
                                                                            textColor="var(--c-text-title)"
                                                                            translationColor="var(--c-text-title)"
                                                                        />
                                                                    </div>
                                                                </div>
                                                                <div className="feed-comment-meta flex items-center gap-0 mt-[2px] ts-13 text-[var(--c-icon)] w-full">
                                                                    <span className="feed-comment-time whitespace-nowrap mr-4">{formatTimeAgo(reply.createdAt)}</span>
                                                                    <button
                                                                        type="button"
                                                                        title="回复"
                                                                        aria-label="回复评论"
                                                                        onClick={(e) => {
                                                                            e.stopPropagation();
                                                                            handleReply(reply);
                                                                        }}
                                                                        className="feed-comment-reply-btn"
                                                                    >
                                                                        回复
                                                                    </button>
                                                                    <div className="ml-auto flex items-center gap-1 -mr-[6px]">
                                                                        <button
                                                                            type="button"
                                                                            title="编辑"
                                                                            aria-label="编辑评论"
                                                                            onClick={(e) => {
                                                                                e.stopPropagation();
                                                                                openCommentEditor(reply);
                                                                            }}
                                                                            className="feed-comment-icon-button"
                                                                        >
                                                                            <Pencil size={13} strokeWidth={1.75} />
                                                                        </button>
                                                                        <button
                                                                            type="button"
                                                                            title="删除"
                                                                            aria-label="删除评论"
                                                                            onClick={(e) => {
                                                                                e.stopPropagation();
                                                                                setDeleteCommentTarget(reply);
                                                                            }}
                                                                            className="feed-comment-icon-button"
                                                                        >
                                                                            <Trash2 size={13} strokeWidth={1.75} />
                                                                        </button>
                                                                    </div>
                                                                </div>
                                                            </div>
                                                        </div>
                                                    );
                                                })}
                                            </div>
                                        )}
                                    </div>
                                );
                            })}
                        </div>
                    )}
                </div>
            )}
            {showShareDialog && <MomentShareDialog postId={post.id}
                onClose={() => setShowShareDialog(false)} onShared={name => {
                    setShowShareDialog(false);
                    setFavoriteNotice(`已分享给 ${name}`);
                    window.setTimeout(() => setFavoriteNotice(""), 1600);
                }} />}
            {favoriteNotice && <div className="feed-favorite-notice" role="status">{favoriteNotice}</div>}
        </div>
    );
}

function MomentInlineBilingualText({
    text,
    defaultExpanded,
    textColor = "var(--c-text)",
    translationColor = "var(--c-icon)",
}: {
    text: string;
    defaultExpanded: boolean;
    textColor?: string;
    translationColor?: string;
}) {
    const bilingual = splitBilingualText(text);
    const [expanded, setExpanded] = useState(defaultExpanded);

    useEffect(() => {
        setExpanded(defaultExpanded);
    }, [text, defaultExpanded]);

    if (!bilingual) {
        return <span className="feed-inline-text whitespace-pre-wrap break-words" style={{ color: textColor }}>{text}</span>;
    }

    return (
        <span className="feed-inline-bilingual whitespace-pre-wrap break-words" style={{ color: textColor }}>
            <span className="feed-inline-original whitespace-pre-wrap break-words">{bilingual.original}</span>
            {" "}
            <button
                type="button"
                className="feed-inline-translation-toggle chat-bilingual-toggle text-[var(--c-action-blue,#246bfd)] opacity-80"
                onClick={(e) => {
                    e.stopPropagation();
                    setExpanded(v => !v);
                }}
                aria-expanded={expanded}
            >
                {expanded ? "收起中文" : "中文"}
            </button>
            {expanded && (
                <span className="feed-inline-translation whitespace-pre-wrap break-words" style={{ color: translationColor }}>
                    {" / "}
                    {bilingual.translated}
                </span>
            )}
        </span>
    );
}

// ── Time formatting helper ──

function formatTimeAgo(isoStr: string): string {
    const now = Date.now();
    const then = new Date(isoStr).getTime();
    const diff = Math.floor((now - then) / 1000);

    if (diff < 60) return "刚刚";
    if (diff < 3600) return `${Math.floor(diff / 60)}分钟前`;
    if (diff < 86400) return `${Math.floor(diff / 3600)}小时前`;
    if (diff < 172800) return "昨天";
    if (diff < 604800) return `${Math.floor(diff / 86400)}天前`;

    const d = new Date(isoStr);
    return `${d.getMonth() + 1}月${d.getDate()}日`;
}
