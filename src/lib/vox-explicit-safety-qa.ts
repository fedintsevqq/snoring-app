import { VOX_KNOWLEDGE_TOPICS, VOX_KNOWLEDGE_VERSION } from "./vox-knowledge";
import { VOX_URGENT_SIGNS, type VoxUrgentSignId } from "./vox-safety";

export type QaSafetyState = Readonly<{
  session: string;
  revision: number;
  pending: Readonly<{ signId: VoxUrgentSignId; token: string }> | null;
  confirmed: VoxUrgentSignId | null;
  mode: "neutral" | "education" | "refusal";
}>;
export type QaSafetyAction =
  | { type: "choose"; revision: number; signId: VoxUrgentSignId }
  | {
      type: "confirm";
      revision: number;
      signId: VoxUrgentSignId;
      token: string;
    }
  | { type: "cancel"; revision: number; token: string }
  | {
      type: "reassess" | "education" | "refusal" | "unknown";
      revision: number;
    };

export function createQaSafetyState(): QaSafetyState {
  return Object.freeze({
    session: crypto.randomUUID(),
    revision: 0,
    pending: null,
    confirmed: null,
    mode: "neutral",
  });
}
function readQaSafetyAction(value: unknown): QaSafetyAction | null {
  try {
    if (!value || typeof value !== "object" || Array.isArray(value))
      return null;
    const proto = Object.getPrototypeOf(value);
    if (proto !== Object.prototype && proto !== null) return null;
    const d = Object.getOwnPropertyDescriptors(value);
    const type = d.type?.value,
      revision = d.revision?.value;
    if (!Number.isSafeInteger(revision) || revision < 0) return null;
    const fields = ["type", "revision"];
    if (type === "choose" || type === "confirm") fields.push("signId");
    if (type === "confirm" || type === "cancel") fields.push("token");
    if (
      ![
        "choose",
        "confirm",
        "cancel",
        "reassess",
        "education",
        "refusal",
        "unknown",
      ].includes(type)
    )
      return null;
    if (
      Reflect.ownKeys(d).length !== fields.length ||
      !fields.every((k) => d[k] && Object.hasOwn(d[k], "value"))
    )
      return null;
    if (
      fields.includes("signId") &&
      !VOX_URGENT_SIGNS.some((s) => s.id === d.signId.value)
    )
      return null;
    if (
      fields.includes("token") &&
      (typeof d.token.value !== "string" ||
        d.token.value.length < 1 ||
        d.token.value.length > 128)
    )
      return null;
    return Object.freeze({
      type,
      revision,
      ...(fields.includes("signId") ? { signId: d.signId.value } : {}),
      ...(fields.includes("token") ? { token: d.token.value } : {}),
    }) as QaSafetyAction;
  } catch {
    return null;
  }
}

export function qaSafetyTransition(
  state: QaSafetyState,
  action: QaSafetyAction,
  trustedActivation: boolean,
): QaSafetyState {
  const parsed = readQaSafetyAction(action);
  if (
    trustedActivation !== true ||
    !parsed ||
    state.revision !== parsed.revision ||
    state.revision >= Number.MAX_SAFE_INTEGER - 1
  )
    return state;
  action = parsed;
  const revision = state.revision + 1;
  const next = (changes: Partial<QaSafetyState>) =>
    Object.freeze({ ...state, revision, ...changes });
  switch (action.type) {
    case "choose":
      if (!VOX_URGENT_SIGNS.some((s) => s.id === action.signId)) return state;
      return next({
        pending: Object.freeze({
          signId: action.signId,
          token: state.session + "." + revision,
        }),
        mode: "neutral",
      });
    case "confirm":
      if (
        !state.pending ||
        state.pending.signId !== action.signId ||
        state.pending.token !== action.token
      )
        return state;
      return next({ confirmed: action.signId, pending: null, mode: "neutral" });
    case "cancel":
      if (!state.pending || state.pending.token !== action.token) return state;
      return next({ pending: null });
    case "reassess":
      return next({ confirmed: null, pending: null, mode: "neutral" });
    case "education":
    case "refusal":
      if (state.confirmed || state.pending) return state;
      return next({ mode: action.type });
    case "unknown":
      if (state.confirmed || state.pending) return state;
      return next({ mode: "neutral" });
  }
}
/** QA-only data boundary. No model is connected in this draft; proposals are not actions. */
export function validateQaEducationProposal(raw: string, requestToken: string) {
  if (typeof raw !== "string" || raw.length > 2048 || !requestToken)
    return null;
  let v: unknown;
  try {
    v = JSON.parse(raw);
  } catch {
    return null;
  }
  if (!v || typeof v !== "object" || Array.isArray(v)) return null;
  const p = v as Record<string, unknown>,
    keys = Object.keys(p).sort();
  if (
    keys.join(",") !== "kind,registryVersion,requestToken,sourceIds,topicId" ||
    p.kind !== "proposal" ||
    p.registryVersion !== VOX_KNOWLEDGE_VERSION ||
    p.requestToken !== requestToken
  )
    return null;
  const topic = VOX_KNOWLEDGE_TOPICS.find((t) => t.id === p.topicId);
  if (
    !topic ||
    !Array.isArray(p.sourceIds) ||
    p.sourceIds.length !== topic.sourceIds.length ||
    !topic.sourceIds.every(
      (source, i) => source === (p.sourceIds as unknown[])[i],
    )
  )
    return null;
  return topic;
}

// In-memory browser session store survives route/disclosure remounts. The
// fixed server snapshot contains no personal choice; never share live state
// across SSR requests. A full reload starts a genuinely new neutral session.
export function createQaSafetyStore(initial = createQaSafetyState()) {
  let current = initial;
  const subscribers = new Set<() => void>();
  return {
    snapshot: () => current,
    subscribe: (listener: () => void) => {
      subscribers.add(listener);
      return () => {
        subscribers.delete(listener);
      };
    },
    dispatch: (action: QaSafetyAction, trusted: boolean) => {
      const updated = qaSafetyTransition(current, action, trusted);
      if (updated === current) return;
      current = updated;
      for (const listener of subscribers) listener();
    },
  };
}
const serverSnapshot: QaSafetyState = Object.freeze({
  session: "server",
  revision: 0,
  pending: null,
  confirmed: null,
  mode: "neutral",
});
let browserStore: ReturnType<typeof createQaSafetyStore> | undefined;
function store() {
  if (typeof window === "undefined")
    throw Error("Browser QA store unavailable");
  return (browserStore ??= createQaSafetyStore());
}
export const qaSafetyBrowserSnapshot = () => store().snapshot();
export const qaSafetyServerSnapshot = () => serverSnapshot;
export const qaSafetySubscribe = (listener: () => void) =>
  store().subscribe(listener);
// The live browser store accepts active genuine DOM events, never an asserted
// trust Boolean. This is a UI boundary, not a sandbox against arbitrary
// same-origin script execution. No model transport is wired to it.
type NativeActivation = { event: Event; type: string; target: Element };
function nativeActivation(value: unknown): NativeActivation | null {
  if (typeof window === "undefined" || !(value instanceof window.Event))
    return null;
  try {
    // Use native getters to reject prototype impostors and own-property aliases.
    const descriptor = (name: string) =>
      Object.getOwnPropertyDescriptor(window.Event.prototype, name)?.get?.call(
        value,
      );
    const target = descriptor("target"),
      type = descriptor("type");
    if (
      value.isTrusted !== true ||
      !descriptor("currentTarget") ||
      !(target instanceof window.Element) ||
      typeof type !== "string"
    )
      return null;
    return { event: value, type, target };
  } catch {
    return null;
  }
}
type PreparedConfirmation = {
  button: Element;
  revision: number;
  token: string;
  kind: "keyboard" | "pointer";
  key?: string;
};
let prepared: PreparedConfirmation | null = null;
export function qaSafetyForgetConfirmation() {
  prepared = null;
}
function confirmButton(activation: NativeActivation) {
  return activation.target.closest("button[data-qa-confirm]");
}
function currentConfirm(
  button: Element | null,
  state: QaSafetyState,
): button is Element {
  return (
    !!button &&
    !!state.pending &&
    button.getAttribute("data-qa-revision") === String(state.revision) &&
    button.getAttribute("data-qa-token") === state.pending.token &&
    button.getAttribute("data-qa-sign-id") === state.pending.signId &&
    button.closest('[data-vox-qa="explicit-safety"]') !== null
  );
}
function isConfirmKey(key: string) {
  return key === "Enter" || key === " ";
}
export function qaSafetyPrepareConfirmation(event: Event) {
  const active = nativeActivation(event);
  if (!active) return;
  const state = store().snapshot(),
    button = confirmButton(active);
  if (!currentConfirm(button, state) || !state.pending) return;
  if (
    active.type === "keydown" &&
    event instanceof window.KeyboardEvent &&
    !event.repeat &&
    isConfirmKey(event.key)
  ) {
    prepared = {
      button,
      revision: state.revision,
      token: state.pending.token,
      kind: "keyboard",
      key: event.key,
    };
  } else if (
    active.type === "pointerdown" &&
    event instanceof window.PointerEvent &&
    event.isPrimary &&
    event.button === 0
  ) {
    prepared = {
      button,
      revision: state.revision,
      token: state.pending.token,
      kind: "pointer",
    };
  }
}
function activationMatches(
  active: NativeActivation,
  action: QaSafetyAction,
  state: QaSafetyState,
): boolean {
  const target = active.target;
  const revisionMatches = (element: Element | null): element is Element =>
    !!element &&
    element.getAttribute("data-qa-revision") === String(action.revision) &&
    element.closest('[data-vox-qa="explicit-safety"]') !== null;
  if (action.type === "confirm") {
    const button = confirmButton(active),
      saved = prepared;
    prepared = null;
    if (
      !currentConfirm(button, state) ||
      !revisionMatches(button) ||
      !state.pending ||
      action.token !== state.pending.token ||
      action.signId !== state.pending.signId
    )
      return false;
    const same =
      saved?.button === button &&
      saved.revision === action.revision &&
      saved.token === action.token;
    if (active.type === "keyup" && active.event instanceof window.KeyboardEvent)
      return (
        !!same &&
        saved?.kind === "keyboard" &&
        saved.key === active.event.key &&
        !active.event.repeat
      );
    if (active.type !== "click" || !(active.event instanceof window.MouseEvent))
      return false;
    // A genuine accessibility activation can have detail=0 with no pointer.
    // Native Enter/Space default activation is prevented by the confirm control.
    if (active.event.detail === 0) return saved === null;
    return !!same && saved?.kind === "pointer";
  }
  if (action.type === "unknown")
    return (
      active.type === "submit" &&
      revisionMatches(target.closest("form[data-qa-text]"))
    );
  if (
    action.type === "cancel" &&
    active.type === "keydown" &&
    active.event instanceof window.KeyboardEvent
  )
    return (
      active.event.key === "Escape" &&
      !active.event.repeat &&
      revisionMatches(target.closest("[data-qa-pending]")) &&
      target.closest("[data-qa-pending]")?.getAttribute("data-qa-token") ===
        action.token
    );
  if (active.type !== "click") return false;
  const button = target.closest("button");
  if (!revisionMatches(button)) return false;
  switch (action.type) {
    case "choose":
      return button.getAttribute("data-qa-sign") === action.signId;
    case "cancel":
      return (
        button.hasAttribute("data-qa-cancel") &&
        button.getAttribute("data-qa-token") === action.token
      );
    case "reassess":
      return button.hasAttribute("data-qa-reassess");
    case "education":
      return button.hasAttribute("data-qa-education");
    case "refusal":
      return button.hasAttribute("data-qa-refusal");
    default:
      return false;
  }
}
export function qaSafetyDispatch(action: QaSafetyAction, event: Event) {
  const parsed = readQaSafetyAction(action);
  if (!parsed) return;
  action = parsed;
  const active = nativeActivation(event);
  if (!active) return;
  const current = store().snapshot();
  if (
    current.revision !== action.revision ||
    !activationMatches(active, action, current)
  )
    return;
  prepared = null;
  store().dispatch(action, true);
}
