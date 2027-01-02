// A session's secrets beside it, a place's in its Settings, and the form that an agent asks for one with: for Pi Roam's own
// page, and for an app that is older than this. What is typed is never the request's draft, which others could read.
import { Button, Input } from "@earendil-works/elanor-react";
import { type Context, defineFacet, type SessionId, type Static, Translations, type WorkspaceId } from "@earendil-works/pi-roam/v1";
import {
	ErrorLine,
	type Held,
	CheckRow,
	KeyIcon,
	type Owned,
	plugin,
	type RequestFormProps,
	requestForm,
	type ThingSettingsProps,
	thingPage,
	useAction,
	useHeld,
	useMessages,
} from "@earendil-works/pi-roam/v1/web";
import { switchesPage } from "@earendil-works/pi-roam/v1/web/harness";
import { SessionParts, sidePart } from "@earendil-works/pi-roam/v1/web/transcript";
import { type FormEvent, useEffect, useId, useState } from "react";
import {
	Ask,
	type InheritedVault,
	type Kept,
	type SecretInput as SecretEntryInput,
	SWITCHES,
	ToolsKind,
	TTL,
	Vault,
	VaultKind,
	type VaultTarget,
} from "./contract.ts";
import { messages } from "./messages.ts";
import { secretName } from "./names.ts";
import { formatDuration, formatRemaining, parseCustomTtl, TTL_PRESETS, type TtlUnit } from "./ttl.ts";
import styles from "./vault.module.css";

const SHORT_PERMANENT_THRESHOLD = 6;
const token = plugin("shanhai.vault").sidePart<undefined>("pane");
const THING_READ = ["secrets"] as const;

export default defineFacet((_host, self) => {
	thingPage(self, VaultKind, {
		title: messages.message("title"),
		icon: KeyIcon,
		views: [],
		configuration: true,
		face: { share: true },
		settings: { component: VaultSettings, read: THING_READ },
	});
	self.contribute(SessionParts, [
		sidePart({ token, title: messages.message("title"), icon: KeyIcon, component: Pane }),
	]);
	// `keepDraft`: a refresh leaves the form, and what is typed in it, where it is (values stay in local React state).
	requestForm(self, Ask, AskForm, { icon: KeyIcon, keepDraft: true });
	switchesPage(self, ToolsKind, {
		makeRow: CheckRow,
		title: messages.message("toolsTitle"),
		icon: KeyIcon,
		switches: SWITCHES,
		note: messages.message("toolsNote"),
		hiddenLine: messages.message("toolsHidden"),
		labels: { request: { label: messages.message("toolRequest") }, list: { label: messages.message("toolList") } },
	});
	self.contribute(Translations, messages.translations);
});

const READ = ["secrets", "inherited", "targets"] as const;
type SessionAccess = Held<typeof Vault, typeof READ>;

/** The time now, by the second while `on`. */
function useNow(on: boolean): number {
	const [now, setNow] = useState(Date.now);
	useEffect(() => {
		if (!on) return;
		setNow(Date.now());
		const timer = setInterval(() => setNow(Date.now()), 1000);
		return () => clearInterval(timer);
	}, [on]);
	return now;
}

/** A secret as typed: of several lines too (a key file), without what a copy leaves at its end. */
const typed = (value: string) => value.replace(/[\r\n]+$/, "");
const isEmpty = (value: string) => typed(value).trim() === "";
const isLive = (secret: Kept, now: number) => secret.expiresAt === null || secret.expiresAt > now;

type ExpiryDraft = {
	/** Preset ms as string (`"1800000"`), `"permanent"`, or `"custom"`. */
	readonly choice: string;
	readonly amount: string;
	readonly unit: TtlUnit;
};

function draftFromTtl(ttlMs: number | null): ExpiryDraft {
	if (ttlMs === null) return { choice: "permanent", amount: "60", unit: "minutes" };
	if ((TTL_PRESETS as readonly number[]).includes(ttlMs)) {
		return { choice: String(ttlMs), amount: "60", unit: "minutes" };
	}
	if (ttlMs % (24 * 60 * 60_000) === 0) {
		return { choice: "custom", amount: String(ttlMs / (24 * 60 * 60_000)), unit: "days" };
	}
	if (ttlMs % (60 * 60_000) === 0) {
		return { choice: "custom", amount: String(ttlMs / (60 * 60_000)), unit: "hours" };
	}
	return { choice: "custom", amount: String(Math.max(1, Math.round(ttlMs / 60_000))), unit: "minutes" };
}

function resolveDraft(
	draft: ExpiryDraft,
): { readonly ok: true; readonly ttlMs: number | null } | { readonly ok: false } {
	if (draft.choice === "permanent") return { ok: true, ttlMs: null };
	if (draft.choice === "custom") {
		const ms = parseCustomTtl(draft.amount, draft.unit);
		return ms === undefined ? { ok: false } : { ok: true, ttlMs: ms };
	}
	const ms = Number(draft.choice);
	return Number.isInteger(ms) && ms > 0 ? { ok: true, ttlMs: ms } : { ok: false };
}

/**
 * A field for a secret. A text area, as a password field drops line breaks; its text is drawn as dots, and it asks the
 * browser and password managers to keep nothing of it.
 */
function SecretInput({
	id,
	name,
	value,
	placeholder,
	disabled,
	onChange,
}: {
	id: string;
	name: string;
	value: string;
	placeholder?: string | undefined;
	disabled?: boolean;
	onChange: (value: string) => void;
}) {
	return (
		<textarea
			id={id}
			name={name}
			className={styles.secret}
			rows={1}
			autoComplete="off"
			autoCapitalize="off"
			autoCorrect="off"
			spellCheck={false}
			data-1p-ignore=""
			data-lpignore="true"
			placeholder={placeholder}
			disabled={disabled}
			value={value}
			onChange={(event) => onChange(event.target.value)}
			onKeyDown={(event) => {
				// As in a password field. A pasted line break stays.
				if (event.key !== "Enter" || event.nativeEvent.isComposing) return;
				event.preventDefault();
				event.currentTarget.form?.requestSubmit();
			}}
		/>
	);
}

/** Compact expiry selector: presets, Custom duration, and optionally Permanent. */
function ExpiryPicker({
	id,
	label,
	draft,
	allowPermanent,
	disabled,
	onChange,
}: {
	id: string;
	label: string;
	draft: ExpiryDraft;
	allowPermanent: boolean;
	disabled?: boolean;
	onChange: (next: ExpiryDraft) => void;
}) {
	const { t } = useMessages(messages);
	return (
		<div className={styles.question}>
			<label htmlFor={id}>
				{label}
				<select
					id={id}
					name="ttl"
					className={styles.select}
					disabled={disabled}
					data-ttl-select=""
					value={draft.choice}
					onChange={(event) => onChange({ ...draft, choice: event.target.value })}
				>
					{allowPermanent && <option value="permanent">{t("permanent")}</option>}
					{TTL_PRESETS.map((ms) => (
						<option key={ms} value={String(ms)}>
							{formatDuration(ms)}
						</option>
					))}
					<option value="custom">{t("custom")}</option>
				</select>
			</label>
			{draft.choice === "custom" && (
				<div className={styles.customRow} data-ttl-custom="">
					<input
						type="number"
						min={1}
						step="any"
						name="ttlAmount"
						aria-label={t("customAmount")}
						className={styles.number}
						disabled={disabled}
						value={draft.amount}
						onChange={(event) => onChange({ ...draft, amount: event.target.value })}
					/>
					<select
						name="ttlUnit"
						aria-label={t("customUnit")}
						className={styles.select}
						disabled={disabled}
						value={draft.unit}
						onChange={(event) => onChange({ ...draft, unit: event.target.value as TtlUnit })}
					>
						<option value="minutes">{t("unitMinutes")}</option>
						<option value="hours">{t("unitHours")}</option>
						<option value="days">{t("unitDays")}</option>
					</select>
				</div>
			)}
		</div>
	);
}

type SecretRowActions = {
	readonly owned: Owned;
	readonly renew: (name: string, ctx: Context) => Promise<unknown>;
	readonly setExpiry: (name: string, ttlMs: number | null, ctx: Context) => Promise<unknown>;
	readonly remove: (name: string, ctx: Context) => Promise<unknown>;
	/** When set, "Make permanent" promotes from session to a chosen ancestor target instead of in-place `setExpiry(null)`. */
	readonly promote?:
		| {
				readonly targets: readonly VaultTarget[];
				readonly run: (name: string, target: VaultTarget, ctx: Context) => Promise<unknown>;
		  }
		| undefined;
	/** Whether in-place TTL editing may pick "Permanent" directly (true for Vault Things, false for session-local). */
	readonly allowPermanentInPlace: boolean;
};

function SecretRow({
	secret,
	now,
	scopeLabel,
	overridden,
	actions,
	replace,
}: {
	secret: Kept;
	now: number;
	scopeLabel?: string | undefined;
	overridden?: boolean;
	actions?: SecretRowActions | undefined;
	replace?: (() => void) | undefined;
}) {
	const { t } = useMessages(messages);
	const action = useAction(actions?.owned);
	const key = useId();
	const [editingTtl, setEditingTtl] = useState(false);
	const [promoting, setPromoting] = useState(false);
	const [ttlDraft, setTtlDraft] = useState<ExpiryDraft>(() => draftFromTtl(secret.ttlMs));
	const [wrong, setWrong] = useState<string>();
	const { name, purpose, expiresAt, ttlMs, locked } = secret;

	const openTtl = () => {
		setPromoting(false);
		setWrong(undefined);
		setTtlDraft(draftFromTtl(ttlMs));
		setEditingTtl(true);
	};

	const applyTtl = (event: FormEvent) => {
		event.preventDefault();
		if (!actions || action.pending) return;
		const resolved = resolveDraft(ttlDraft);
		if (!resolved.ok) return setWrong(t("badTtl"));
		setWrong(undefined);
		void action
			.run((ctx) => actions.setExpiry(name, resolved.ttlMs, ctx))
			.then((result) => {
				if (result.kind === "done") setEditingTtl(false);
			});
	};

	const promoteTo = (target: VaultTarget) => {
		if (!actions?.promote || action.pending) return;
		setWrong(undefined);
		void action
			.run((ctx) => actions.promote!.run(name, target, ctx))
			.then((result) => {
				if (result.kind === "done") setPromoting(false);
			});
	};

	const makePermanent = () => {
		if (!actions || action.pending) return;
		if (actions.promote) {
			const targets = actions.promote.targets;
			if (targets.length === 1) {
				promoteTo(targets[0]!);
			} else if (targets.length > 1) {
				setEditingTtl(false);
				setPromoting((open) => !open);
			}
			return;
		}
		void action.run((ctx) => actions.setExpiry(name, null, ctx));
	};

	const canMakePermanent =
		expiresAt !== null &&
		!locked &&
		actions !== undefined &&
		(actions.allowPermanentInPlace || (actions.promote !== undefined && actions.promote.targets.length > 0));

	return (
		<section className={styles.item} data-secret={name}>
			<div className={styles.titleRow}>
				<strong>{name}</strong>
				{scopeLabel && (
					<span className={styles.badge} data-secret-scope-badge="">
						{scopeLabel}
					</span>
				)}
				{expiresAt === null && (
					<span className={styles.badge} data-secret-permanent="">
						{t("permanent")}
					</span>
				)}
				{overridden && (
					<span className={styles.badge} data-secret-overridden="">
						{t("overridden")}
					</span>
				)}
				{locked && <span className={`${styles.badge} ${styles.badgeWarn}`}>{t("locked")}</span>}
			</div>
			{purpose !== "" && <span className={styles.muted}>{purpose}</span>}
			{locked && <span className={styles.warn}>{t("lockedHelp")}</span>}
			{expiresAt !== null && (
				<span className={styles.muted} data-secret-left="">
					{t("left", formatRemaining(expiresAt - now, ttlMs))}
				</span>
			)}
			{actions && (
				<div className={styles.row}>
					{expiresAt !== null && !locked && (
						<Button
							hierarchy="tertiary"
							disabled={action.pending}
							data-secret-renew=""
							onClick={() => void action.run((ctx) => actions.renew(name, ctx))}
						>
							{t("renew")}
						</Button>
					)}
					{!locked && (
						<Button
							hierarchy="tertiary"
							disabled={action.pending}
							data-secret-ttl=""
							onClick={() => (editingTtl ? setEditingTtl(false) : openTtl())}
						>
							{t("changeTtl")}
						</Button>
					)}
					{canMakePermanent && (
						<Button hierarchy="tertiary" disabled={action.pending} data-secret-promote="" onClick={makePermanent}>
							{t("makePermanent")}
						</Button>
					)}
					{replace && (
						<Button hierarchy="tertiary" disabled={action.pending} data-secret-replace="" onClick={replace}>
							{t("replace")}
						</Button>
					)}
					<Button
						hierarchy="tertiary"
						semantic="negative"
						disabled={action.pending}
						data-secret-delete=""
						onClick={() => void action.run((ctx) => actions.remove(name, ctx))}
					>
						{t("remove")}
					</Button>
				</div>
			)}
			{editingTtl && actions && (
				<form className={styles.inlineBox} data-ttl-form="" onSubmit={applyTtl}>
					<ExpiryPicker
						id={`${key}-ttl`}
						label={t("expires")}
						draft={ttlDraft}
						allowPermanent={actions.allowPermanentInPlace}
						disabled={action.pending}
						onChange={(next) => {
							setWrong(undefined);
							setTtlDraft(next);
						}}
					/>
					<ErrorLine text={wrong} />
					<div className={styles.row}>
						<Button type="submit" hierarchy="primary" pending={action.pending} data-ttl-apply="">
							{t("apply")}
						</Button>
						<Button hierarchy="tertiary" onClick={() => setEditingTtl(false)}>
							{t("cancel")}
						</Button>
					</div>
				</form>
			)}
			{promoting && actions?.promote && (
				<div className={styles.inlineBox} data-promote-picker="">
					<span className={styles.muted}>{t("promoteTo")}</span>
					<div className={styles.row}>
						{actions.promote.targets.map((target) => (
							<Button
								key={target.workspace}
								hierarchy="secondary"
								disabled={action.pending}
								data-promote-target={target.workspace}
								onClick={() => promoteTo(target)}
							>
								{target.place}
							</Button>
						))}
						<Button hierarchy="tertiary" onClick={() => setPromoting(false)}>
							{t("cancel")}
						</Button>
					</div>
				</div>
			)}
			<ErrorLine text={action.error} />
		</section>
	);
}

type EditorScope = { readonly kind: "session" } | { readonly kind: "target"; readonly target: VaultTarget };

function SecretEditor({
	owned,
	secret,
	existingNames,
	targets,
	defaultTtlMs,
	allowPermanent,
	onSave,
	close,
}: {
	owned: Owned;
	secret?: Kept | undefined;
	existingNames: (scope: EditorScope) => readonly Kept[];
	targets?: readonly VaultTarget[] | undefined;
	defaultTtlMs: number | null;
	allowPermanent: boolean;
	onSave: (input: SecretEntryInput, scope: EditorScope, ctx: Context) => Promise<unknown>;
	close: () => void;
}) {
	const { t } = useMessages(messages);
	const action = useAction(owned);
	const key = useId();
	const [scopeKey, setScopeKey] = useState<string>("session");
	const [name, setName] = useState(secret?.name ?? "");
	const [purpose, setPurpose] = useState(secret?.purpose ?? "");
	const [value, setValue] = useState("");
	const [ttlDraft, setTtlDraft] = useState<ExpiryDraft>(() => draftFromTtl(secret ? secret.ttlMs : defaultTtlMs));
	const [ttlTouched, setTtlTouched] = useState(false);
	const [wrong, setWrong] = useState<string>();

	const hasTargets = !secret && targets !== undefined && targets.length > 0;
	const chosenTarget = hasTargets ? targets.find((each) => each.workspace === scopeKey) : undefined;
	const scope: EditorScope = chosenTarget ? { kind: "target", target: chosenTarget } : { kind: "session" };
	const effectiveAllowPermanent = allowPermanent || chosenTarget !== undefined || hasTargets;

	const as = secretName(name);
	const change = (set: (val: string) => void) => (val: string) => {
		setWrong(undefined);
		set(val);
	};

	const changeScope = (nextKey: string) => {
		setScopeKey(nextKey);
		setWrong(undefined);
		if (!ttlTouched) {
			setTtlDraft(draftFromTtl(nextKey === "session" ? TTL : null));
		} else if (nextKey === "session" && ttlDraft.choice === "permanent") {
			setTtlDraft(draftFromTtl(TTL));
		}
	};

	const changeTtl = (next: ExpiryDraft) => {
		setWrong(undefined);
		setTtlTouched(true);
		setTtlDraft(next);
		// Picking Permanent in session add form smoothly targets the first writable permanent scope (Project / Global).
		if (next.choice === "permanent" && !allowPermanent && hasTargets && scopeKey === "session") {
			setScopeKey(targets[0]!.workspace);
		}
	};

	const save = (event: FormEvent) => {
		event.preventDefault();
		if (action.pending) return;
		if (!as) return setWrong(t("badName"));
		if (isEmpty(value)) return setWrong(t("empty"));
		const resolved = resolveDraft(ttlDraft);
		if (!resolved.ok) return setWrong(t("badTtl"));
		setWrong(undefined);
		void action
			.run((ctx) =>
				onSave({ name: as, purpose: purpose.trim(), value: typed(value), ttlMs: resolved.ttlMs }, scope, ctx),
			)
			.then((result) => {
				if (result.kind === "done") close();
			});
	};

	const currentExisting = existingNames(scope);
	const taken = !secret && as !== undefined && currentExisting.some((each) => each.name === as);
	const cleanValue = typed(value);
	const shortPermanent =
		ttlDraft.choice === "permanent" &&
		cleanValue.length > 0 &&
		cleanValue.length < SHORT_PERMANENT_THRESHOLD;

	return (
		<form className={styles.item} data-secret-form="" autoComplete="off" onSubmit={save}>
			{hasTargets && (
				<label htmlFor={`${key}-scope`}>
					{t("where")}
					<select
						id={`${key}-scope`}
						name="scope"
						className={styles.select}
						data-secret-scope=""
						value={scopeKey}
						onChange={(event) => changeScope(event.target.value)}
					>
						<option value="session">{t("thisSession")}</option>
						{targets.map((target) => (
							<option key={target.workspace} value={target.workspace}>
								{target.place}
							</option>
						))}
					</select>
				</label>
			)}
			{secret ? (
				<strong>{secret.name}</strong>
			) : (
				<label htmlFor={`${key}-name`}>
					{t("name")}
					<Input
						id={`${key}-name`}
						name="name"
						required
						autoCapitalize="characters"
						spellCheck={false}
						value={name}
						onValueChange={change(setName)}
					/>
					<span className={styles.muted}>
						{taken
							? chosenTarget
								? t("replacesIn", as, chosenTarget.place)
								: t("replaces", as)
							: as && as !== name
								? t("savedAs", as)
								: t("nameHelp")}
					</span>
				</label>
			)}
			<label htmlFor={`${key}-value`}>
				{t("value")}
				<SecretInput id={`${key}-value`} name="value" value={value} onChange={change(setValue)} />
				{shortPermanent && <span className={styles.muted}>{t("shortWarning")}</span>}
			</label>
			<label htmlFor={`${key}-purpose`}>
				{t("purpose")}
				<Input id={`${key}-purpose`} name="purpose" value={purpose} onValueChange={setPurpose} />
			</label>
			<ExpiryPicker
				id={`${key}-ttl`}
				label={t("expires")}
				draft={ttlDraft}
				allowPermanent={effectiveAllowPermanent}
				disabled={action.pending}
				onChange={changeTtl}
			/>
			<ErrorLine text={wrong ?? action.error} />
			<div className={styles.row}>
				<Button type="submit" hierarchy="primary" pending={action.pending} data-secret-save="">
					{t("save")}
				</Button>
				<Button hierarchy="tertiary" onClick={close}>
					{t("cancel")}
				</Button>
			</div>
		</form>
	);
}

/** Settings part for a Global or Project/Workspace Secrets Vault thing. */
export function VaultSettings({ held, readOnly }: ThingSettingsProps<typeof VaultKind, typeof THING_READ>) {
	const { t } = useMessages(messages);
	// Of which secret the form is open; "": of a new one.
	const [open, setOpen] = useState<string>();
	const edit = readOnly ? undefined : held.can.edit;
	const hasExpiring = held.data.secrets.some((secret) => secret.expiresAt !== null);
	const now = useNow(hasExpiring);
	const secrets = held.data.secrets.filter((secret) => isLive(secret, now));
	const close = () => setOpen(undefined);

	const actions: SecretRowActions | undefined = edit
		? {
				owned: edit,
				renew: (name, ctx) => edit.renew({ name }, ctx),
				setExpiry: (name, ttlMs, ctx) => edit.setExpiry({ name, ttlMs }, ctx),
				remove: (name, ctx) => edit.remove({ name }, ctx),
				allowPermanentInPlace: true,
			}
		: undefined;

	return (
		<div className={styles.settings} data-vault-settings="">
			<p className={styles.muted}>{t("vaultIntro")}</p>
			<div className={styles.section}>
				{edit &&
					(open === "" ? (
						<SecretEditor
							owned={edit}
							existingNames={() => secrets}
							defaultTtlMs={null}
							allowPermanent={true}
							onSave={(input, _scope, ctx) => edit.save({ secrets: [input] }, ctx)}
							close={close}
						/>
					) : (
						<div>
							<Button hierarchy="secondary" data-vault-add="" onClick={() => setOpen("")}>
								{t("add")}
							</Button>
						</div>
					))}
				{secrets.length === 0 && <p>{t("none")}</p>}
				{secrets.map((secret) => {
					const editKey = secret.name;
					return edit && open === editKey ? (
						<SecretEditor
							key={secret.name}
							owned={edit}
							secret={secret}
							existingNames={() => secrets}
							defaultTtlMs={secret.ttlMs}
							allowPermanent={true}
							onSave={(input, _scope, ctx) => edit.save({ secrets: [input] }, ctx)}
							close={close}
						/>
					) : (
						<SecretRow
							key={secret.name}
							secret={secret}
							now={now}
							actions={actions}
							replace={edit ? () => setOpen(editKey) : undefined}
						/>
					);
				})}
			</div>
		</div>
	);
}

export function Pane({ session }: { session: SessionId }) {
	const { t } = useMessages(messages);
	const hold = useHeld(Vault, { session }, READ);
	if (hold.kind === "ready") return <SessionVaultList held={hold.held} />;
	return <p className={styles.pane}>{t(hold.kind === "loading" ? "loading" : "denied")}</p>;
}

function SessionVaultList({ held }: { held: SessionAccess }) {
	const { t } = useMessages(messages);
	// Of which secret the form is open: `session:<name>`, `thing:<vault>:<name>`; "": of a new one.
	const [open, setOpen] = useState<string>();
	const edit = held.can.edit;
	const hasExpiring =
		held.data.secrets.some((secret) => secret.expiresAt !== null) ||
		held.data.inherited.some((vault) => vault.secrets.some((secret) => secret.expiresAt !== null));
	const now = useNow(hasExpiring);
	const sessionSecrets = held.data.secrets.filter((secret) => isLive(secret, now));
	const inherited = held.data.inherited;
	const targets = held.data.targets;
	const close = () => setOpen(undefined);

	// Track names already defined in nearer layers so shadowed inherited entries get an "Overridden" badge.
	const seenNames = new Set(sessionSecrets.map((secret) => secret.name));
	const inheritedWithShadow = inherited.map((vault) => {
		const live = vault.secrets.filter((secret) => isLive(secret, now));
		const entries = live.map((secret) => ({ secret, overridden: seenNames.has(secret.name) }));
		for (const secret of live) seenNames.add(secret.name);
		return { vault, entries };
	});

	const sessionActions: SecretRowActions | undefined = edit
		? {
				owned: held,
				renew: (name, ctx) => edit.renew({ name }, ctx),
				setExpiry: (name, ttlMs, ctx) => edit.setExpiry({ name, ttlMs }, ctx),
				remove: (name, ctx) => edit.remove({ name }, ctx),
				promote:
					targets.length > 0
						? {
								targets,
								run: (name, target, ctx) =>
									edit.promote(
										{
											name,
											workspace: target.workspace,
											...(target.thing !== null ? { thing: target.thing } : {}),
										},
										ctx,
									),
							}
						: undefined,
				allowPermanentInPlace: false,
			}
		: undefined;

	const actionsForInherited = (vault: InheritedVault): SecretRowActions | undefined =>
		edit && vault.canEdit
			? {
					owned: held,
					renew: (name, ctx) => edit.renew({ name, thing: vault.thing }, ctx),
					setExpiry: (name, ttlMs, ctx) => edit.setExpiry({ name, ttlMs, thing: vault.thing }, ctx),
					remove: (name, ctx) => edit.remove({ name, thing: vault.thing }, ctx),
					allowPermanentInPlace: true,
				}
			: undefined;

	const existingForScope = (scope: EditorScope): readonly Kept[] => {
		if (scope.kind === "session") return sessionSecrets;
		return inherited.find((v) => v.workspace === scope.target.workspace)?.secrets ?? [];
	};

	const hasAnyInheritedSecrets = inheritedWithShadow.some(({ entries }) => entries.length > 0);

	return (
		<div className={styles.pane} data-vault="">
			<p className={styles.muted}>{t("intro")}</p>
			{edit &&
				(open === "" ? (
					<SecretEditor
						owned={held}
						existingNames={existingForScope}
						targets={targets}
						defaultTtlMs={TTL}
						allowPermanent={false}
						onSave={(input, scope, ctx) =>
							scope.kind === "target"
								? edit.save(
										{
											secrets: [input],
											target: {
												workspace: scope.target.workspace,
												...(scope.target.thing !== null ? { thing: scope.target.thing } : {}),
											},
										},
										ctx,
									)
								: edit.save({ secrets: [input] }, ctx)
						}
						close={close}
					/>
				) : (
					<div>
						<Button hierarchy="secondary" data-vault-add="" onClick={() => setOpen("")}>
							{t("add")}
						</Button>
					</div>
				))}

			<div className={styles.section} data-vault-session="">
				{hasAnyInheritedSecrets && (
					<h3 className={styles.heading}>{t("thisSession")}</h3>
				)}
				{sessionSecrets.length === 0 && (
					<p>{t("none")}</p>
				)}
				{sessionSecrets.map((secret) => {
					const editKey = `session:${secret.name}`;
					return edit && open === editKey ? (
						<SecretEditor
							key={secret.name}
							owned={held}
							secret={secret}
							existingNames={() => sessionSecrets}
							defaultTtlMs={secret.ttlMs}
							allowPermanent={false}
							onSave={(input, _scope, ctx) => edit.save({ secrets: [input] }, ctx)}
							close={close}
						/>
					) : (
						<SecretRow
							key={secret.name}
							secret={secret}
							now={now}
							actions={sessionActions}
							replace={edit ? () => setOpen(editKey) : undefined}
						/>
					);
				})}
			</div>

			{hasAnyInheritedSecrets && (
				<div className={styles.section} data-vault-inherited="">
					{inheritedWithShadow
						.filter(({ entries }) => entries.length > 0)
						.map(({ vault, entries }) => {
							const rowActions = actionsForInherited(vault);
							return (
								<div key={vault.thing} className={styles.group} data-inherited-vault={vault.thing}>
									<div className={styles.groupHeader}>
										<span className={styles.muted}>
											{vault.place ? `${vault.place} · ${vault.name}` : vault.name}
										</span>
									</div>
									{entries.map(({ secret, overridden }) => {
										const editKey = `thing:${vault.thing}:${secret.name}`;
										return edit && vault.canEdit && open === editKey ? (
											<SecretEditor
												key={secret.name}
												owned={held}
												secret={secret}
												existingNames={() => vault.secrets}
												defaultTtlMs={secret.ttlMs}
												allowPermanent={true}
												onSave={(input, _scope, ctx) =>
													edit.save(
														{
															secrets: [input],
															target: { workspace: vault.workspace, thing: vault.thing },
														},
														ctx,
													)
												}
												close={close}
											/>
										) : (
											<SecretRow
												key={secret.name}
												secret={secret}
												now={now}
												overridden={overridden}
												actions={rowActions}
												replace={edit && vault.canEdit ? () => setOpen(editKey) : undefined}
											/>
										);
									})}
								</div>
							);
						})}
				</div>
			)}
		</div>
	);
}

type AskProps = RequestFormProps<Static<typeof Ask.input>, Static<typeof Ask.answer>>;

export function AskForm(form: AskProps) {
	if (form.status === "resolved" && form.mine) return <Answered asked={form.input.secrets} saved={form.mine.saved} />;
	if (!form.canAnswer && !form.refreshing) return null;
	return <Wanted {...form} />;
}

function Answered({ asked, saved }: { asked: Static<typeof Ask.input>["secrets"]; saved: readonly string[] }) {
	const { t } = useMessages(messages);
	return (
		<dl className={styles.answered} data-ask-answered="">
			{asked.map(({ name, label }) => (
				<div key={name}>
					<dt className={styles.muted}>{label ?? name}</dt>
					<dd>{saved.includes(name) ? t("savedAs", name) : t("blank")}</dd>
				</div>
			))}
		</dl>
	);
}

type AskExpiryChoice = {
	/** Preset ms as string, `"custom"`, or `"perm:<workspaceId>"`. */
	readonly choice: string;
	readonly amount: string;
	readonly unit: TtlUnit;
};

const DEFAULT_ASK_EXPIRY: AskExpiryChoice = { choice: String(TTL), amount: "60", unit: "minutes" };

function Wanted({ session, input, canAnswer, refreshing, pending, failed, answer, decline }: AskProps) {
	const { t } = useMessages(messages);
	const key = useId();
	const hold = useHeld(Vault, session === undefined ? undefined : { session }, READ);
	const held = hold.kind === "ready" ? hold.held : undefined;
	const action = useAction(held);
	const [values, setValues] = useState<Record<string, string>>({});
	const [expiries, setExpiries] = useState<Record<string, AskExpiryChoice>>({});
	const [wrong, setWrong] = useState<string>();
	const busy = pending || action.pending || !canAnswer;
	const given = input.secrets.filter(({ name }) => typed(values[name] ?? "") !== "");
	const can = held?.can.edit;
	const targets = held?.data.targets ?? [];
	const inherited = held?.data.inherited ?? [];

	const expiryOf = (id: string): AskExpiryChoice => expiries[id] ?? DEFAULT_ASK_EXPIRY;

	const send = async () => {
		if (busy) return;
		if (given.length === 0) return setWrong(t("nothing"));
		if (given.some(({ name }) => isEmpty(values[name]!))) return setWrong(t("empty"));

		// Resolve TTL / permanent target for every answered secret before saving anything.
		const sessionBatch: SecretEntryInput[] = [];
		const targetBatches = new Map<WorkspaceId, { target: VaultTarget; secrets: SecretEntryInput[] }>();
		for (const q of given) {
			const choice = expiryOf(q.name);
			if (choice.choice.startsWith("perm:")) {
				const workspace = choice.choice.slice(5) as WorkspaceId;
				const target = targets.find((each) => each.workspace === workspace);
				if (!target) return setWrong(t("failed"));
				const batch = targetBatches.get(workspace) ?? { target, secrets: [] };
				batch.secrets.push({ name: q.name, purpose: q.purpose, value: typed(values[q.name]!), ttlMs: null });
				targetBatches.set(workspace, batch);
			} else {
				const resolved = resolveDraft(choice);
				if (!resolved.ok) return setWrong(t("badTtl"));
				sessionBatch.push({
					name: q.name,
					purpose: q.purpose,
					value: typed(values[q.name]!),
					...(resolved.ttlMs === TTL ? {} : { ttlMs: resolved.ttlMs }),
				});
			}
		}

		setWrong(undefined);
		if (!can) return setWrong(t("failed"));
		const saved = await action.run(async (ctx) => {
			if (sessionBatch.length > 0) await can.save({ secrets: sessionBatch }, ctx);
			for (const { target, secrets } of targetBatches.values()) await can.save({ secrets, target: { workspace: target.workspace, ...(target.thing === null ? {} : { thing: target.thing }) } }, ctx);
		});
		if (saved.kind !== "done") return;
		await answer({ saved: given.map(({ name }) => name) });
	};

	return (
		<form
			className={styles.ask}
			data-ask-form=""
			autoComplete="off"
			inert={refreshing}
			onSubmit={(event) => {
				event.preventDefault();
				void send();
			}}
		>
			{input.secrets.map(({ name, label, purpose }, index) => {
				const field = `${key}-${index}`;
				const change = (value: string) => {
					setWrong(undefined);
					setValues((all) => ({ ...all, [name]: value }));
				};
				const choice = expiryOf(name);
				const setChoice = (next: AskExpiryChoice) => {
					setWrong(undefined);
					setExpiries((all) => ({ ...all, [name]: next }));
				};
				const permTarget = choice.choice.startsWith("perm:")
					? targets.find((each) => each.workspace === choice.choice.slice(5))
					: undefined;
				const inheritedMatch = inherited.find((vault) => vault.secrets.some((each) => each.name === name));
				const inTargetVault =
					permTarget
						? inherited
								.find((vault) => vault.workspace === permTarget.workspace)
								?.secrets.some((each) => each.name === name)
						: false;
				const inSession = held?.data.secrets.some((each) => each.name === name);
				const cleanVal = typed(values[name] ?? "");
				const shortPerm =
					permTarget !== undefined && cleanVal.length > 0 && cleanVal.length < SHORT_PERMANENT_THRESHOLD;

				return (
					<div key={name} className={styles.question} data-wanted={name}>
						<label htmlFor={field}>
							<strong>{label ?? name}</strong>
						</label>
						<span className={styles.words}>{t("why", purpose)}</span>
						<SecretInput
							id={field}
							name={name}
							value={values[name] ?? ""}
							disabled={busy}
							onChange={change}
						/>
						<div className={styles.customRow}>
							<label htmlFor={`${field}-keep`} className={styles.muted}>
								{t("keepFor")}
							</label>
							<select
								id={`${field}-keep`}
								name={`${name}-ttl`}
								className={styles.select}
								disabled={busy}
								data-ask-ttl={name}
								value={choice.choice}
								onChange={(event) => setChoice({ ...choice, choice: event.target.value })}
							>
								{TTL_PRESETS.map((ms) => (
									<option key={ms} value={String(ms)}>
										{formatDuration(ms)}
									</option>
								))}
								<option value="custom">{t("custom")}</option>
								{targets.map((target) => (
									<option key={target.workspace} value={`perm:${target.workspace}`}>
										{t("permanentIn", target.place)}
									</option>
								))}
							</select>
							{choice.choice === "custom" && (
								<>
									<input
										type="number"
										min={1}
										step="any"
										name={`${name}-ttl-amount`}
										aria-label={t("customAmount")}
										className={styles.number}
										disabled={busy}
										value={choice.amount}
										onChange={(event) => setChoice({ ...choice, amount: event.target.value })}
									/>
									<select
										name={`${name}-ttl-unit`}
										aria-label={t("customUnit")}
										className={styles.select}
										disabled={busy}
										value={choice.unit}
										onChange={(event) => setChoice({ ...choice, unit: event.target.value as TtlUnit })}
									>
										<option value="minutes">{t("unitMinutes")}</option>
										<option value="hours">{t("unitHours")}</option>
										<option value="days">{t("unitDays")}</option>
									</select>
								</>
							)}
						</div>
						<span className={styles.muted}>
							{t("hidden")}
							{permTarget
									? inTargetVault && ` ${t("replacesIn", name, permTarget.place)}`
									: inSession
										? ` ${t("replaces", name)}`
										: inheritedMatch && ` ${t("overridesFrom", name, inheritedMatch.place)}`}
						</span>
						{shortPerm && <span className={styles.muted}>{t("shortWarning")}</span>}
					</div>
				);
			})}
			{/* Its space is always there: the transcript follows its end, so a line that comes would move the fields up from
			   under a click, which then takes the focus to the composer, and a password with it. */}
			<div className={styles.problem} data-ask-problem="">
				<ErrorLine text={wrong ?? action.error ?? (failed ? t("failed") : undefined)} />
			</div>
			<div className={styles.row}>
				<Button type="submit" hierarchy="primary" pending={busy} data-ask-send="">
					{t("save")}
				</Button>
				<Button hierarchy="tertiary" disabled={busy} data-ask-decline="" onClick={() => void decline()}>
					{t("decline")}
				</Button>
			</div>
		</form>
	);
}

