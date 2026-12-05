"use client";

import { useEffect, useState, useTransition } from "react";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogFooter,
  DialogDescription,
} from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { Badge } from "@/components/ui/badge";
import { AlertCircle, Plus, Trash2, Type, Hash, Palette, ListChecks, FileText, ImagePlus, Camera, X, Loader2, Images, Keyboard } from "lucide-react";
import { ColourPickerDialog, type ColourPickerRow, type MyColoursPrompt } from "@/components/admin/colour-picker-dialog";
import { IconPickerDialog } from "@/components/admin/icon-picker-dialog";
import { KEYCAP_ICON_BY_ID } from "@/lib/keycap-icons";
import { ProductImageGalleryPicker } from "@/components/admin/product-image-gallery-picker";
import { getActiveColoursForPicker, getMyColoursForPicker } from "@/actions/admin-colours";
import {
  addConfigField,
  updateConfigField,
  uploadSelectOptionImage,
  removeSelectOptionImage,
  type ConfigField,
} from "@/actions/configurator";
import { generateVariantSku } from "@/lib/sku";
import {
  TextFieldConfigSchema,
  NumberFieldConfigSchema,
  ColourFieldConfigSchema,
  SelectFieldConfigSchema,
  TextareaFieldConfigSchema,
  KeycapSeqConfigSchema,
  type FieldType,
  type AnyFieldConfig,
  type TextFieldConfig,
  type NumberFieldConfig,
  type ColourFieldConfig,
  type SelectFieldConfig,
  type TextareaFieldConfig,
  type KeycapSeqConfig,
} from "@/lib/config-fields";
// Quick task 260430-icx — Novel rich-text editor for `textarea` field config.
import { NovelRichTextEditor } from "@/components/admin/novel-rich-text-editor";
import { BRAND } from "@/lib/brand";

// ============================================================================
// Phase 19-04 — config-field-modal
// Add/Edit dialog for a single configurator field.
// Switches inner form by fieldType.
// ============================================================================

type Props = {
  open: boolean;
  onOpenChange: (v: boolean) => void;
  productId: string;
  mode: "add" | "edit";
  initialField?: ConfigField;
  /**
   * Pattern B refetch — called after successful save to refresh builder.
   * In edit mode, receives the updated ConfigField so the builder can
   * run auto-fill logic (e.g. Base → Clicker/Letter palette sync).
   */
  onSaved: (savedField?: ConfigField) => Promise<void> | void;
  /** Product slug — threaded to SelectConfigForm for SKU autogen. */
  productSlug?: string;
};

type FieldTypeMeta = {
  value: FieldType;
  label: string;
  description: string;
  Icon: typeof Type;
};

const FIELD_TYPES: FieldTypeMeta[] = [
  { value: "text",     label: "Text",      description: "Short typed input",       Icon: Type },
  { value: "number",   label: "Number",    description: "Numeric value",           Icon: Hash },
  { value: "colour",   label: "Colour",    description: "Pick from palette",       Icon: Palette },
  { value: "select",   label: "Select",    description: "Choose from a list",      Icon: ListChecks },
  // Quick task 260430-icx — admin-authored content block (read-only on PDP).
  { value: "textarea", label: "Rich Text", description: "Admin description block", Icon: FileText },
  // Phase 25 (25-05) — mixed letter+icon keycap sequence (square keychain).
  { value: "keycapseq", label: "Keycaps", description: "Letters + icons sequence", Icon: Keyboard },
];

// ---------------------------------------------------------------------------
// Type-specific config forms
// ---------------------------------------------------------------------------

/**
 * Default allowed-character set for a NEW free-text field.
 *
 * Was "A-Z", which is correct for keycap sequences (every character becomes a
 * printed part) but wrong for ordinary text. Because configurator-form.tsx
 * strips disallowed characters on each keystroke, that default silently made
 * spaces and digits untypable: a "First day of school date" field accepted no
 * numbers at all, and names ran together. Existing fields keep whatever is
 * stored; this only changes what a new field starts with.
 */
export const DEFAULT_TEXT_ALLOWED_CHARS = "A-Za-z0-9 .,'-";

export function TextConfigForm({
  value,
  onChange,
}: {
  value: Partial<TextFieldConfig>;
  onChange: (v: Partial<TextFieldConfig>) => void;
}) {
  return (
    <div className="space-y-3">
      <div className="space-y-1">
        <Label htmlFor="textPlaceholder">Placeholder (shown inside the empty box)</Label>
        <Input
          id="textPlaceholder"
          value={value.placeholder ?? ""}
          onChange={(e) => onChange({ ...value, placeholder: e.target.value || undefined })}
          placeholder="e.g. Put your link here"
          className="h-9"
          maxLength={80}
        />
        <p className="text-xs text-muted-foreground">
          The grey prompt the customer sees before typing. Leave blank for the default.
        </p>
      </div>
      <div className="space-y-1">
        <Label htmlFor="maxLength">Max length</Label>
        <Input
          id="maxLength"
          type="number"
          min={1}
          max={200}
          value={value.maxLength ?? 8}
          onChange={(e) => onChange({ ...value, maxLength: Number(e.target.value) })}
          className="h-9 w-28"
        />
        <p className="text-xs text-muted-foreground">1–200 characters</p>
      </div>
      <div className="space-y-1">
        <Label htmlFor="allowedChars">Allowed characters (regex char class)</Label>
        <Input
          id="allowedChars"
          value={value.allowedChars ?? DEFAULT_TEXT_ALLOWED_CHARS}
          onChange={(e) => onChange({ ...value, allowedChars: e.target.value })}
          placeholder="e.g. A-Za-z0-9 .,'-"
          className="h-9"
        />
        <p className="text-xs text-muted-foreground">
          Anything outside this set is <strong>silently deleted as the customer
          types</strong> — they get no error. Keep the space if the field takes
          more than one word, and add <code>0-9</code> for dates or numbers.
          Use <code>A-Z</code> only when every character becomes a separate
          printed part, such as keychain letters.
        </p>
      </div>
      <div className="flex items-center gap-3">
        <Switch
          id="uppercase"
          checked={value.uppercase ?? true}
          onCheckedChange={(v) => onChange({ ...value, uppercase: v })}
        />
        <Label htmlFor="uppercase" className="cursor-pointer">Force uppercase</Label>
      </div>
      <div className="flex items-center gap-3">
        <Switch
          id="profanityCheck"
          checked={value.profanityCheck ?? false}
          onCheckedChange={(v) => onChange({ ...value, profanityCheck: v })}
        />
        <Label htmlFor="profanityCheck" className="cursor-pointer">Profanity check</Label>
      </div>
      <p className="text-xs text-muted-foreground bg-slate-50 rounded px-3 py-2">
        Preview: customer types up to {value.maxLength ?? 8} character(s), {value.uppercase ? "uppercase" : "any case"}
      </p>
    </div>
  );
}

export function NumberConfigForm({
  value,
  onChange,
}: {
  value: Partial<NumberFieldConfig>;
  onChange: (v: Partial<NumberFieldConfig>) => void;
}) {
  return (
    <div className="space-y-3">
      <div className="grid grid-cols-3 gap-3">
        <div className="space-y-1">
          <Label htmlFor="numMin">Min</Label>
          <Input
            id="numMin"
            type="number"
            value={value.min ?? 1}
            onChange={(e) => onChange({ ...value, min: Number(e.target.value) })}
            className="h-9"
          />
        </div>
        <div className="space-y-1">
          <Label htmlFor="numMax">Max</Label>
          <Input
            id="numMax"
            type="number"
            value={value.max ?? 10}
            onChange={(e) => onChange({ ...value, max: Number(e.target.value) })}
            className="h-9"
          />
        </div>
        <div className="space-y-1">
          <Label htmlFor="numStep">Step</Label>
          <Input
            id="numStep"
            type="number"
            min={0.01}
            step={0.01}
            value={value.step ?? 1}
            onChange={(e) => onChange({ ...value, step: Number(e.target.value) })}
            className="h-9"
          />
        </div>
      </div>
      <p className="text-xs text-muted-foreground">
        Range: {value.min ?? 1} to {value.max ?? 10}, step {value.step ?? 1}
      </p>
    </div>
  );
}

export function ColourConfigForm({
  productId,
  value,
  onChange,
}: {
  productId: string;
  value: Partial<ColourFieldConfig>;
  onChange: (v: Partial<ColourFieldConfig>) => void;
}) {
  const [pickerOpen, setPickerOpen] = useState(false);
  const [knownRows, setKnownRows] = useState<ColourPickerRow[]>([]);
  const [myColoursPrompt, setMyColoursPrompt] = useState<MyColoursPrompt | null>(null);
  const [hasMyColours, setHasMyColours] = useState(false);
  const ids = value.allowedColorIds ?? [];

  // Fetch My Colours on mount to check if prompt should be shown
  useEffect(() => {
    let cancelled = false;
    getMyColoursForPicker()
      .then((rows) => {
        if (!cancelled && rows.length > 0) {
          setHasMyColours(true);
          setMyColoursPrompt({
            myColours: rows,
            onSkip: () => {
              setMyColoursPrompt(null);
            },
          });
        }
      })
      .catch(() => {
        // Fail soft — no My Colours available
        if (!cancelled) setHasMyColours(false);
      });
    return () => {
      cancelled = true;
    };
  }, []);

  // Build a lookup map from whatever rows we received from the picker.
  const rowById = new Map(knownRows.map((r) => [r.id, r]));

  return (
    <div className="space-y-3">
      <div className="flex items-center gap-2">
        <button
          type="button"
          onClick={() => setPickerOpen(true)}
          className="rounded-lg border px-3 py-2 text-sm font-medium hover:bg-slate-50 transition-colors min-h-[36px]"
          style={{ borderColor: BRAND.green, color: BRAND.green }}
        >
          Choose colours…
        </button>
        <span className="text-xs text-muted-foreground">
          {ids.length === 0 ? "No colours selected" : `${ids.length} colour${ids.length === 1 ? "" : "s"} selected`}
        </span>
      </div>

      {ids.length > 0 && (
        <div className="flex flex-wrap gap-2">
          {ids.map((id) => {
            const row = rowById.get(id);
            if (!row) return null;
            return (
              <span
                key={id}
                title={row.name}
                aria-label={row.name}
                className="inline-block rounded-full shrink-0"
                style={{
                  width: 32,
                  height: 32,
                  backgroundColor: row.hex,
                  border: "1px solid rgba(0,0,0,0.12)",
                  boxShadow: "inset 0 0 0 2px #fff",
                }}
              />
            );
          })}
        </div>
      )}

      {/* ColourPickerDialog in select-multiple mode (D-08) */}
      <ColourPickerDialog
        open={pickerOpen}
        onOpenChange={setPickerOpen}
        mode="select-multiple"
        productId={productId}
        optionId=""
        alreadyAttachedColourIds={new Set()}
        preSelectedColourIds={ids}
        onSelectMultiple={(selectedIds, selectedRows) => {
          setKnownRows(selectedRows);
          onChange({ ...value, allowedColorIds: selectedIds });
          setPickerOpen(false);
        }}
        onConfirmed={() => {}}
        myColoursPrompt={myColoursPrompt || undefined}
      />
    </div>
  );
}

// ---------------------------------------------------------------------------
// Phase 25 (25-05) — keycapseq field config form.
// Combines TextConfigForm's letter constraints (maxSlots/allowedChars/
// uppercase/profanity) with a ColourConfigForm-style "Select icons" button
// that opens IconPickerDialog to stage `allowedIconIds` (mirrors allowedColorIds,
// D-09). Selected icons render back as a thumbnail strip resolved via
// KEYCAP_ICON_BY_ID with a count Badge.
// ---------------------------------------------------------------------------
export function KeycapSeqConfigForm({
  value,
  onChange,
}: {
  value: Partial<KeycapSeqConfig>;
  onChange: (v: Partial<KeycapSeqConfig>) => void;
}) {
  const [pickerOpen, setPickerOpen] = useState(false);
  const iconIds = value.allowedIconIds ?? [];

  return (
    <div className="space-y-3">
      {/* Letter constraints (mirrors TextConfigForm) */}
      <div className="space-y-1">
        <Label htmlFor="maxSlots">Max keycaps</Label>
        <Input
          id="maxSlots"
          type="number"
          min={1}
          max={200}
          value={value.maxSlots ?? 8}
          onChange={(e) => onChange({ ...value, maxSlots: Number(e.target.value) })}
          className="h-9 w-28"
        />
        <p className="text-xs text-muted-foreground">
          1–200 keycaps (letters + icons combined)
        </p>
      </div>
      <div className="space-y-1">
        <Label htmlFor="keycapAllowedChars">Allowed characters (regex char class)</Label>
        <Input
          id="keycapAllowedChars"
          value={value.allowedChars ?? "A-Z"}
          onChange={(e) => onChange({ ...value, allowedChars: e.target.value })}
          placeholder="e.g. A-Z"
          className="h-9"
        />
        <p className="text-xs text-muted-foreground">
          Each character becomes a physical keycap, so <code>A-Z</code> is
          correct here. Do not add a space: there is no blank keycap part.
        </p>
      </div>
      <div className="flex items-center gap-3">
        <Switch
          id="keycapUppercase"
          checked={value.uppercase ?? true}
          onCheckedChange={(v) => onChange({ ...value, uppercase: v })}
        />
        <Label htmlFor="keycapUppercase" className="cursor-pointer">Force uppercase</Label>
      </div>
      <div className="flex items-center gap-3">
        <Switch
          id="keycapProfanityCheck"
          checked={value.profanityCheck ?? true}
          onCheckedChange={(v) => onChange({ ...value, profanityCheck: v })}
        />
        <Label htmlFor="keycapProfanityCheck" className="cursor-pointer">Profanity check</Label>
      </div>

      {/* Allowed icons (mirrors ColourConfigForm swatch strip) */}
      <div className="space-y-2 pt-1">
        <Label className="text-xs uppercase tracking-wide text-slate-500">Allowed icons</Label>
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => setPickerOpen(true)}
            className="rounded-lg border px-3 py-2 text-sm font-medium hover:bg-slate-50 transition-colors min-h-[36px]"
            style={{ borderColor: BRAND.purple, color: BRAND.purple }}
          >
            Select icons
          </button>
          <span className="text-xs text-muted-foreground">
            {iconIds.length === 0
              ? "No icons selected"
              : `${iconIds.length} icon${iconIds.length === 1 ? "" : "s"} selected`}
          </span>
        </div>

        {iconIds.length > 0 && (
          <div className="flex flex-wrap items-center gap-2">
            <Badge variant="secondary" className="text-xs">
              {iconIds.length}
            </Badge>
            {iconIds.map((id) => {
              const icon = KEYCAP_ICON_BY_ID[id];
              if (!icon) return null;
              return (
                // eslint-disable-next-line @next/next/no-img-element
                <img
                  key={id}
                  src={icon.imageUrl}
                  alt=""
                  title={icon.label}
                  aria-label={icon.label}
                  className="rounded-md object-contain shrink-0"
                  style={{ width: 32, height: 32, border: "1px solid rgba(0,0,0,0.12)" }}
                />
              );
            })}
          </div>
        )}
        <p className="text-xs text-muted-foreground">
          Icons the customer can pick for icon keycaps. Leave empty to offer letters only.
        </p>
      </div>

      {/* IconPickerDialog — stages allowedIconIds (D-09) */}
      <IconPickerDialog
        open={pickerOpen}
        onOpenChange={setPickerOpen}
        initialSelectedIds={iconIds}
        onConfirm={(ids) => {
          onChange({ ...value, allowedIconIds: ids });
          setPickerOpen(false);
        }}
      />
    </div>
  );
}

type SelectOption = {
  label: string;
  value: string;
  price?: number;
  sku?: string;
  imageUrl?: string;
  weight?: number;
  /** quick task 260610-kh3 — per-option custom-text flag */
  customInput?: boolean;
  /** quick task 260610-kh3 — character cap for the custom-text input (1–200) */
  customMaxLength?: number;
  /** admin-editable placeholder for the custom-text input */
  customPlaceholder?: string;
};

// Internal per-option image button — 40×40 square.
// When fieldId is missing and onSaveFieldFirst is provided, clicking auto-saves
// the field first, then proceeds with the upload transparently.
// Filled: thumbnail, hover reveals X remove button.
function SelectOptionImageCell({
  opt,
  fieldId: fieldIdProp,
  productId,
  onImageUrl,
  onSaveFieldFirst,
}: {
  opt: SelectOption;
  fieldId: string | undefined;
  /** Product id — used by the gallery picker to list existing product images. */
  productId: string;
  onImageUrl: (url: string | undefined) => void;
  /** Auto-save the parent field and return its new id. Used when fieldId is absent. */
  onSaveFieldFirst?: () => Promise<{ fieldId: string } | null>;
}) {
  const [uploading, setUploading] = useState(false);
  const [galleryOpen, setGalleryOpen] = useState(false);
  // Track the resolved fieldId locally so that after an auto-save the upload
  // can proceed with the newly returned id even before the parent re-renders.
  const resolvedFieldIdRef = useState<string | undefined>(fieldIdProp)[0];
  // Keep a ref that always holds the latest fieldIdProp so the file-change
  // handler (registered once) can access the most-recent value.
  const fieldIdRef = { current: fieldIdProp };

  const inputRef = useState(() => {
    if (typeof document === "undefined") return null;
    const el = document.createElement("input");
    el.type = "file";
    el.accept = "image/*";
    return el;
  })[0];

  // wire the hidden input's change event once
  useEffect(() => {
    if (!inputRef) return;
    const handler = async () => {
      const file = inputRef.files?.[0];
      if (!file) return;
      const id = fieldIdRef.current;
      if (!id) return;
      setUploading(true);
      const fd = new FormData();
      fd.append("file", file);
      const result = await uploadSelectOptionImage(id, opt.value, fd);
      setUploading(false);
      if (result.ok) {
        onImageUrl(result.imageUrl);
      }
      // reset so same file can be re-selected
      inputRef.value = "";
    };
    inputRef.addEventListener("change", handler);
    return () => inputRef.removeEventListener("change", handler);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [inputRef, opt.value, onImageUrl]);

  // Update ref when prop changes (avoids stale closure in the file handler).
  fieldIdRef.current = fieldIdProp;

  const triggerPicker = async () => {
    if (uploading) return;
    let id = fieldIdRef.current;
    // Auto-save when fieldId is missing and callback is provided.
    if (!id && onSaveFieldFirst) {
      setUploading(true);
      const saved = await onSaveFieldFirst();
      setUploading(false);
      if (!saved?.fieldId) return; // save failed or was cancelled; abort
      id = saved.fieldId;
      fieldIdRef.current = id;
    }
    if (!id) return; // no fieldId and no auto-save callback; do nothing
    inputRef?.click();
  };

  const triggerGallery = async () => {
    if (uploading) return;
    // Auto-save first if needed (same flow as camera upload).
    if (!fieldIdRef.current && onSaveFieldFirst) {
      setUploading(true);
      const saved = await onSaveFieldFirst();
      setUploading(false);
      if (!saved?.fieldId) return;
      fieldIdRef.current = saved.fieldId;
    }
    setGalleryOpen(true);
  };

  const handleRemove = async () => {
    const id = fieldIdRef.current;
    if (!id) return;
    const result = await removeSelectOptionImage(id, opt.value);
    if (result.ok) onImageUrl(undefined);
  };

  const SIZE = 40;
  const ICON_BTN_SIZE = 40;

  // ── Fallback: locked camera when no fieldId AND no auto-save callback ────
  if (!fieldIdProp && !onSaveFieldFirst) {
    return (
      <div className="flex items-center gap-1 shrink-0">
        <div
          className="relative flex items-center justify-center rounded border border-zinc-200 bg-zinc-50"
          style={{ width: SIZE, height: SIZE }}
          title="Save field first to enable image upload"
          aria-label="Image upload locked — save field first"
        >
          <Camera className="h-4 w-4 text-zinc-300" aria-hidden />
          {/* small lock overlay */}
          <span
            className="absolute bottom-0.5 right-0.5 flex items-center justify-center rounded-full bg-zinc-200"
            style={{ width: 14, height: 14 }}
            aria-hidden
          >
            <svg width="8" height="8" viewBox="0 0 10 10" fill="none" aria-hidden>
              <rect x="1.5" y="4.5" width="7" height="5" rx="1" fill="#71717A" />
              <path d="M3 4.5V3a2 2 0 0 1 4 0v1.5" stroke="#71717A" strokeWidth="1.2" strokeLinecap="round" />
            </svg>
          </span>
        </div>
      </div>
    );
  }

  // ── Has image: thumbnail + hover-X + gallery button ──────────────────────
  if (opt.imageUrl) {
    return (
      <div className="flex items-center gap-1 shrink-0">
        <div
          className="group relative rounded border border-zinc-200 overflow-hidden cursor-pointer"
          style={{ width: SIZE, height: SIZE }}
          onClick={triggerPicker}
          title="Click to replace image"
          role="button"
          tabIndex={0}
          onKeyDown={(e) => { if (e.key === "Enter" || e.key === " ") triggerPicker(); }}
        >
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img
            src={
              opt.imageUrl.endsWith("/")
                ? opt.imageUrl + "400w.jpg"
                : opt.imageUrl.includes("/uploads/")
                  ? opt.imageUrl + "/400w.jpg"
                  : opt.imageUrl
            }
            alt={opt.label}
            className="h-full w-full object-cover"
            onError={(e) => { (e.target as HTMLImageElement).style.display = "none"; }}
          />
          {/* Remove button — always visible on touch/mobile, hover-revealed on desktop */}
          <button
            type="button"
            onClick={(e) => { e.stopPropagation(); handleRemove(); }}
            className="absolute inset-0 flex items-center justify-center bg-black/40 opacity-100 md:opacity-0 md:group-hover:opacity-100 focus-visible:opacity-100 transition-opacity duration-150"
            aria-label="Remove image"
            title="Remove image"
          >
            <X className="h-3.5 w-3.5 text-white" />
          </button>
        </div>
        {/* Gallery picker button */}
        <button
          type="button"
          onClick={triggerGallery}
          disabled={uploading}
          className="flex items-center justify-center rounded border border-zinc-200 bg-zinc-50 hover:border-zinc-400 hover:bg-zinc-100 transition-colors duration-150 disabled:opacity-50"
          style={{ width: ICON_BTN_SIZE, height: ICON_BTN_SIZE }}
          aria-label="Pick from product gallery"
          title="Pick from product gallery"
        >
          <Images className="h-4 w-4 text-zinc-400" aria-hidden />
        </button>
        <ProductImageGalleryPicker
          open={galleryOpen}
          onOpenChange={setGalleryOpen}
          productId={productId}
          onSelect={(url) => onImageUrl(url)}
        />
      </div>
    );
  }

  // ── Empty / pending save: camera + gallery buttons ───────────────────────
  return (
    <div className="flex items-center gap-1 shrink-0">
      {/* Camera — upload new */}
      <button
        type="button"
        onClick={triggerPicker}
        disabled={uploading}
        className="flex items-center justify-center rounded border border-zinc-200 bg-zinc-50 hover:border-zinc-400 hover:bg-zinc-100 transition-colors duration-150 disabled:opacity-50"
        style={{ width: SIZE, height: SIZE }}
        aria-label={fieldIdProp ? "Upload option image" : "Upload option image (field will be saved first)"}
        title={fieldIdProp ? "Upload option image" : "Upload option image (saves field first)"}
      >
        {uploading ? (
          <Loader2 className="h-3.5 w-3.5 text-zinc-400 animate-spin" aria-hidden />
        ) : (
          <Camera className="h-4 w-4 text-zinc-400" aria-hidden />
        )}
      </button>
      {/* Gallery — pick existing */}
      <button
        type="button"
        onClick={triggerGallery}
        disabled={uploading}
        className="flex items-center justify-center rounded border border-zinc-200 bg-zinc-50 hover:border-zinc-400 hover:bg-zinc-100 transition-colors duration-150 disabled:opacity-50"
        style={{ width: SIZE, height: SIZE }}
        aria-label="Pick from product gallery"
        title="Pick from product gallery"
      >
        <Images className="h-4 w-4 text-zinc-400" aria-hidden />
      </button>
      <ProductImageGalleryPicker
        open={galleryOpen}
        onOpenChange={setGalleryOpen}
        productId={productId}
        onSelect={(url) => onImageUrl(url)}
      />
    </div>
  );
}

export function SelectConfigForm({
  value,
  onChange,
  fieldId,
  productId,
  productSlug,
  onSaveFieldFirst,
}: {
  value: Partial<SelectFieldConfig>;
  onChange: (v: Partial<SelectFieldConfig>) => void;
  /** fieldId is only available in edit mode (field already saved). Used for image upload. */
  fieldId?: string;
  /** Product id — passed to the gallery picker so it can list existing product images. */
  productId?: string;
  /** Product slug — used to auto-generate SKU when admin types an option label. */
  productSlug?: string;
  /** Auto-save the parent field and return its new id. Used for image upload in add mode. */
  onSaveFieldFirst?: () => Promise<{ fieldId: string } | null>;
}) {
  const options: SelectOption[] = value.options ?? [];

  const updateOption = (index: number, patch: Partial<SelectOption>) => {
    const current = options[index];
    // SKU autogen: when label changes and sku is currently empty, auto-fill.
    // Only autofill if sku was already empty (or undefined) before this patch —
    // never overwrite an admin-entered value.
    let resolvedPatch = patch;
    if (
      "label" in patch &&
      productSlug &&
      patch.label !== undefined &&
      !current?.sku // sku is falsy (empty string or undefined)
    ) {
      const label = patch.label ?? "";
      const autoSku = label.trim() ? generateVariantSku(productSlug, [label]) : "";
      resolvedPatch = { ...patch, sku: autoSku || undefined };
    }
    const next = options.map((o, i) => (i === index ? { ...o, ...resolvedPatch } : o));
    onChange({ ...value, options: next });
  };

  const addOption = () => {
    onChange({ ...value, options: [...options, { label: "", value: "" }] });
  };

  const removeOption = (index: number) => {
    onChange({ ...value, options: options.filter((_, i) => i !== index) });
  };

  return (
    <div className="space-y-1">
      {/* Column header row — hidden on mobile (labels appear inline per field) */}
      <div className="hidden md:grid grid-cols-[minmax(0,1fr)_96px_96px_88px_auto_28px] items-center gap-2 px-3 py-2 text-[10px] uppercase tracking-wide text-zinc-500">
        <span>Label / Value</span>
        <span>Price RM</span>
        <span>SKU</span>
        <span>Weight g</span>
        {/* image + delete placeholders */}
        <span />
        <span />
      </div>

      {options.map((opt, i) => (
        <div
          key={i}
          className="py-2 border-b border-zinc-100 last:border-b-0"
        >
          {/* Main option row — stacks on mobile, 6-col fixed grid on md+ */}
          <div className="grid grid-cols-1 md:grid-cols-[minmax(0,1fr)_96px_96px_88px_auto_28px] items-start md:items-center gap-2">
            {/* Label input — grid column 1 */}
            <Input
              placeholder="Label"
              value={opt.label}
              onChange={(e) =>
                updateOption(i, {
                  label: e.target.value,
                  value: e.target.value.toLowerCase().replace(/\s+/g, "-"),
                })
              }
              className="h-9"
              title="Display label for this option"
              aria-label={`Option ${i + 1} label`}
            />

            {/* Price override */}
            <Input
              placeholder="—"
              type="number"
              min={0}
              step={0.01}
              value={opt.price ?? ""}
              onChange={(e) =>
                updateOption(i, {
                  price: e.target.value === "" ? undefined : Number(e.target.value),
                })
              }
              className="h-9"
              title="Override price — replaces the tier price when this option is selected"
              aria-label={`Option ${i + 1} price override (RM)`}
            />

            {/* SKU */}
            <Input
              placeholder="SKU-001"
              value={opt.sku ?? ""}
              onChange={(e) =>
                updateOption(i, { sku: e.target.value || undefined })
              }
              className="h-9 font-mono text-xs"
              title="SKU for this option (for order fulfilment)"
              aria-label={`Option ${i + 1} SKU`}
            />

            {/* Weight (g) */}
            <Input
              type="number"
              min={0}
              step={1}
              value={opt.weight ?? ""}
              onChange={(e) =>
                updateOption(i, {
                  weight:
                    e.target.value === ""
                      ? undefined
                      : Math.round(Number(e.target.value)),
                })
              }
              placeholder="—"
              className="h-9"
              title="Per-option shipping weight in grams — used for the Delyva shipping quote"
              aria-label={`Option ${i + 1} weight (grams)`}
            />

            {/* Image — camera + gallery buttons */}
            <SelectOptionImageCell
              opt={opt}
              fieldId={fieldId}
              productId={productId ?? "new"}
              onImageUrl={(url) => updateOption(i, { imageUrl: url })}
              onSaveFieldFirst={onSaveFieldFirst}
            />

            {/* Delete */}
            <button
              type="button"
              onClick={() => removeOption(i)}
              className="flex items-center justify-center rounded text-zinc-400 hover:text-red-500 transition-colors duration-150 disabled:opacity-30 shrink-0 h-9"
              aria-label="Remove option"
              disabled={options.length <= 1}
            >
              <Trash2 className="h-3.5 w-3.5" />
            </button>
          </div>

          {/* quick task 260610-kh3 — per-option "Customer types text" sub-row */}
          <div className="mt-1.5 pl-1 space-y-2">
            <div className="flex items-center gap-3">
              <Switch
                id={`customInput-${i}`}
                checked={opt.customInput ?? false}
                onCheckedChange={(v) =>
                  updateOption(i, v
                    ? { customInput: true, customMaxLength: opt.customMaxLength ?? 30 }
                    : { customInput: false, customMaxLength: undefined, customPlaceholder: undefined })
                }
              />
              <Label
                htmlFor={`customInput-${i}`}
                className="text-xs cursor-pointer text-zinc-500 select-none"
              >
                Customer types text
              </Label>
              {opt.customInput && (
                <div className="flex items-center gap-1.5 ml-2">
                  <Label className="text-xs text-zinc-400 whitespace-nowrap">Max length</Label>
                  <Input
                    type="number"
                    min={1}
                    max={200}
                    value={opt.customMaxLength ?? 30}
                    onChange={(e) =>
                      updateOption(i, {
                        customMaxLength:
                          e.target.value === ""
                            ? 30
                            : Math.min(200, Math.max(1, Math.round(Number(e.target.value)))),
                      })
                    }
                    className="h-7 w-16 text-xs"
                    aria-label={`Option ${i + 1} custom text max length`}
                  />
                </div>
              )}
            </div>
            {opt.customInput && (
              <div className="flex items-center gap-1.5">
                <Label className="text-xs text-zinc-400 whitespace-nowrap">Placeholder</Label>
                <Input
                  value={opt.customPlaceholder ?? ""}
                  onChange={(e) =>
                    updateOption(i, { customPlaceholder: e.target.value || undefined })
                  }
                  placeholder="e.g. Put your link here"
                  className="h-7 text-xs flex-1"
                  maxLength={80}
                  aria-label={`Option ${i + 1} custom text placeholder`}
                />
              </div>
            )}
          </div>
        </div>
      ))}

      <button
        type="button"
        onClick={addOption}
        className="mt-2 flex items-center gap-1.5 text-sm font-medium rounded border px-3 py-1.5 hover:bg-slate-50 transition-colors duration-150"
        style={{ borderColor: BRAND.green, color: BRAND.green }}
      >
        <Plus className="h-3.5 w-3.5" />
        Add option
      </button>

      {options.length === 0 && (
        <p className="text-xs text-red-500">At least one option is required</p>
      )}

      {/* 2026-12-05 multi-pick: customer picks several options with quantities */}
      <div className="mt-3 space-y-2 rounded-md border border-slate-200 bg-slate-50 p-3">
        <label className="flex items-start gap-2 text-sm font-medium text-slate-800">
          <input
            type="checkbox"
            className="mt-0.5 h-4 w-4"
            checked={value.multiple === true}
            onChange={(e) =>
              onChange({
                ...value,
                multiple: e.target.checked || undefined,
                minPicks: e.target.checked ? value.minPicks : undefined,
              })
            }
          />
          <span>
            Customer can pick several (with quantity)
            <span className="block text-xs font-normal text-slate-500">
              Each option gets - / + buttons. Price: all picks are counted and looked up in the
              product&apos;s price table (no entry for that number = the product&apos;s set price).
              An option&apos;s Price RM is an extra added for each pick of it.
            </span>
          </span>
        </label>
        {value.multiple === true ? (
          <label className="flex flex-wrap items-center gap-2 pl-6 text-sm text-slate-700">
            Minimum picks
            <input
              type="number"
              min={1}
              max={99}
              step={1}
              inputMode="numeric"
              placeholder="none"
              value={value.minPicks ?? ""}
              onChange={(e) => {
                const n = Number.parseInt(e.target.value, 10);
                onChange({ ...value, minPicks: Number.isInteger(n) && n >= 1 ? Math.min(99, n) : undefined });
              }}
              className="h-9 w-20 rounded border border-slate-300 px-2 text-right text-sm"
              aria-label="Minimum picks"
            />
            <span className="text-xs text-slate-500">Leave empty for no minimum.</span>
          </label>
        ) : null}
      </div>

      <p className="text-xs text-zinc-400 pt-1">
        <strong>Price RM</strong> {value.multiple === true ? "is an extra added for each pick of that option (leave empty for no extra)." : "overrides the tier price."}{" "}
        {!fieldId && !onSaveFieldFirst && (
          <span className="text-amber-600 font-medium">
            Save this field once to unlock image upload.
          </span>
        )}
      </p>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Shared form body — used by both the modal (non-locked) and the inline
// drawer (locked fields). Renders without any Dialog wrapper.
// ---------------------------------------------------------------------------

export type ConfigFieldFormBodyProps = {
  productId: string;
  mode: "add" | "edit";
  initialField?: ConfigField;
  onSaved: (savedField?: ConfigField) => Promise<void> | void;
  onCancel: () => void;
  /** Product slug — threaded through to SelectConfigForm for SKU autogen. */
  productSlug?: string;
};

export function ConfigFieldFormBody({
  productId,
  mode,
  initialField,
  onSaved,
  onCancel,
  productSlug,
}: ConfigFieldFormBodyProps) {
  const [pending, startTransition] = useTransition();
  const [error, setError] = useState<string | null>(null);

  const [fieldType, setFieldType] = useState<FieldType | null>(
    mode === "edit" ? (initialField?.fieldType ?? null) : null,
  );

  const [label, setLabel] = useState(initialField?.label ?? "");
  const [helpText, setHelpText] = useState(initialField?.helpText ?? "");
  const [required, setRequired] = useState(initialField?.required ?? true);

  const [textConfig, setTextConfig] = useState<Partial<TextFieldConfig>>(
    initialField?.fieldType === "text"
      ? (initialField.config as TextFieldConfig)
      : {
          maxLength: 8,
          // Seeded default for a NEW text field. This is the line that
          // actually gets SAVED, so while it said "A-Z" the widened
          // fallback above was dead code and new fields still rejected
          // spaces and digits. Keep the two in step.
          allowedChars: DEFAULT_TEXT_ALLOWED_CHARS,
          uppercase: true,
          profanityCheck: false,
        },
  );
  const [numberConfig, setNumberConfig] = useState<Partial<NumberFieldConfig>>(
    initialField?.fieldType === "number"
      ? (initialField.config as NumberFieldConfig)
      : { min: 1, max: 10, step: 1 },
  );
  const [colourConfig, setColourConfig] = useState<Partial<ColourFieldConfig>>(
    initialField?.fieldType === "colour"
      ? (initialField.config as ColourFieldConfig)
      : { allowedColorIds: [] },
  );
  const [selectConfig, setSelectConfig] = useState<Partial<SelectFieldConfig>>(
    initialField?.fieldType === "select"
      ? (initialField.config as SelectFieldConfig)
      : { options: [{ label: "", value: "" }] },
  );
  // Quick task 260430-icx — textarea (rich text) state.
  const [textareaConfig, setTextareaConfig] = useState<Partial<TextareaFieldConfig>>(
    initialField?.fieldType === "textarea"
      ? (initialField.config as TextareaFieldConfig)
      : { html: "" },
  );
  // Phase 25 (25-05) — keycapseq (mixed letter+icon sequence) state.
  const [keycapSeqConfig, setKeycapSeqConfig] = useState<Partial<KeycapSeqConfig>>(
    initialField?.fieldType === "keycapseq"
      ? (initialField.config as KeycapSeqConfig)
      : { maxSlots: 8, allowedChars: "A-Z", uppercase: true, profanityCheck: true, allowedIconIds: [] },
  );

  const getConfig = (): AnyFieldConfig | null => {
    if (fieldType === "text") return textConfig as AnyFieldConfig;
    if (fieldType === "number") return numberConfig as AnyFieldConfig;
    if (fieldType === "colour") return colourConfig as AnyFieldConfig;
    if (fieldType === "select") return selectConfig as AnyFieldConfig;
    if (fieldType === "textarea") return textareaConfig as AnyFieldConfig;
    if (fieldType === "keycapseq") return keycapSeqConfig as AnyFieldConfig;
    return null;
  };

  const validateConfig = (): string | null => {
    const config = getConfig();
    if (!config) return "Please select a field type";
    if (!label.trim()) return "Label is required";
    const schema =
      fieldType === "text" ? TextFieldConfigSchema
      : fieldType === "number" ? NumberFieldConfigSchema
      : fieldType === "colour" ? ColourFieldConfigSchema
      : fieldType === "select" ? SelectFieldConfigSchema
      : fieldType === "textarea" ? TextareaFieldConfigSchema
      : fieldType === "keycapseq" ? KeycapSeqConfigSchema
      : null;
    if (!schema) return "Unknown field type";
    const result = schema.safeParse(config);
    if (!result.success) {
      return result.error.issues[0]?.message ?? "Invalid configuration";
    }
    return null;
  };

  const handleSave = () => {
    setError(null);
    const validationError = validateConfig();
    if (validationError) {
      setError(validationError);
      return;
    }
    const config = getConfig()!;
    startTransition(async () => {
      let result: { ok: boolean; error?: string };
      if (mode === "add") {
        result = await addConfigField(productId, {
          fieldType: fieldType!,
          label: label.trim(),
          helpText: helpText.trim() || undefined,
          required,
          config,
        });
      } else {
        result = await updateConfigField(initialField!.id, {
          label: label.trim(),
          helpText: helpText.trim() || null,
          required,
          config,
        });
      }
      if (!result.ok) {
        setError("error" in result ? (result.error ?? "Save failed") : "Save failed");
        return;
      }
      let savedField: ConfigField | undefined;
      if (mode === "edit" && initialField) {
        savedField = {
          ...initialField,
          label: initialField.locked ? initialField.label : label.trim(),
          fieldType: fieldType!,
          helpText: helpText.trim() || null,
          required,
          config: config as ConfigField["config"],
        };
      }
      await onSaved(savedField);
    });
  };

  /**
   * Auto-save variant for image-upload trigger in add mode.
   * Runs the same validation + addConfigField call but outside startTransition
   * so it can return a Promise that resolves with the new fieldId.
   * Returns null on validation failure or server error.
   */
  const saveAndGetFieldId = async (): Promise<{ fieldId: string } | null> => {
    setError(null);
    const validationError = validateConfig();
    if (validationError) {
      setError(validationError);
      return null;
    }
    const config = getConfig()!;
    const result = await addConfigField(productId, {
      fieldType: fieldType!,
      label: label.trim(),
      helpText: helpText.trim() || undefined,
      required,
      config,
    });
    if (!result.ok) {
      setError("error" in result ? (result.error ?? "Save failed") : "Save failed");
      return null;
    }
    // Notify parent (closes modal / refreshes list) after image upload completes.
    // Fire-and-forget: we don't await here so the upload can proceed immediately.
    void onSaved(undefined);
    return { fieldId: result.field.id };
  };

  return (
    <div className="space-y-4">
      {/* Error banner */}
      {error && (
        <div
          role="alert"
          className="flex gap-2 items-start rounded-md border border-red-200 bg-red-50 p-3 text-sm text-red-800"
        >
          <AlertCircle className="h-4 w-4 mt-0.5 shrink-0" aria-hidden />
          <span>{error}</span>
        </div>
      )}

      {/* Field type picker (add mode only) — icon cards, 2 cols mobile / 5 cols desktop */}
      {mode === "add" && (
        <div className="space-y-2">
          <Label className="text-xs uppercase tracking-wide text-slate-500">
            1. Choose field type
          </Label>
          <div className="grid grid-cols-2 gap-2 sm:grid-cols-5">
            {FIELD_TYPES.map((ft) => {
              const selected = fieldType === ft.value;
              return (
                <button
                  key={ft.value}
                  type="button"
                  onClick={() => setFieldType(ft.value)}
                  className="group relative flex flex-col items-center justify-center gap-1.5 rounded-lg border p-3 text-center transition-all min-h-[88px] hover:bg-slate-50"
                  style={{
                    border: selected ? `2px solid ${BRAND.green}` : "1px solid #E4E4E7",
                    background: selected ? `${BRAND.green}0D` : "white",
                    color: BRAND.ink,
                  }}
                  title={ft.description}
                >
                  <ft.Icon
                    className="h-5 w-5 shrink-0 transition-colors"
                    style={{ color: selected ? BRAND.green : "#71717A" }}
                    aria-hidden
                  />
                  <span className="text-sm font-semibold leading-none">{ft.label}</span>
                  <span className="text-[11px] leading-tight text-slate-500">
                    {ft.description}
                  </span>
                </button>
              );
            })}
          </div>
        </div>
      )}

      {/* Edit mode: locked type badge */}
      {mode === "edit" && fieldType && (
        <div className="flex items-center gap-2 flex-wrap">
          <Label>Field type</Label>
          <Badge variant="secondary" className="capitalize">
            {fieldType}
          </Badge>
          <span className="text-xs text-muted-foreground">(cannot change)</span>
          {initialField?.locked && (
            <Badge
              variant="secondary"
              className="text-xs"
              style={{ backgroundColor: "#DBEAFE", color: "#1D4ED8" }}
            >
              Locked
            </Badge>
          )}
        </div>
      )}

      {/* Common fields — grouped under a "Basics" section card */}
      {fieldType && (
        <>
          <div className="rounded-lg border border-slate-200 bg-slate-50/40 p-4 space-y-3">
            <Label className="text-xs uppercase tracking-wide text-slate-500">
              {mode === "add" ? "2. Basics" : "Basics"}
            </Label>
          <div className="space-y-1">
            <Label htmlFor="fieldLabel">Label *</Label>
            {mode === "edit" && initialField?.locked ? (
              <>
                <Input
                  id="fieldLabel"
                  value={label}
                  readOnly
                  disabled
                  className="h-9 bg-slate-50 text-slate-400 cursor-not-allowed"
                  title="Locked label — fixed for Keyboard Clicker products"
                />
                <p className="text-xs text-muted-foreground">
                  Locked label — fixed for Keyboard Clicker products
                </p>
              </>
            ) : (
              <Input
                id="fieldLabel"
                value={label}
                onChange={(e) => setLabel(e.target.value)}
                placeholder="e.g. Your name"
                className="h-9"
                maxLength={80}
              />
            )}
          </div>

          <div className="space-y-1">
            <Label htmlFor="helpText">Help text</Label>
            <Input
              id="helpText"
              value={helpText}
              onChange={(e) => setHelpText(e.target.value)}
              placeholder="Optional hint shown to customer"
              className="h-9"
              maxLength={200}
            />
          </div>

          <div className="flex items-center gap-3">
            <Switch
              id="required"
              checked={required}
              onCheckedChange={setRequired}
            />
            <Label htmlFor="required" className="cursor-pointer">Required</Label>
          </div>
          </div>

          {/* Type-specific settings card */}
          <div className="rounded-lg border border-slate-200 bg-white p-4 space-y-3">
            <Label className="text-xs uppercase tracking-wide text-slate-500">
              {mode === "add" ? "3. " : ""}
              {fieldType === "text"
                ? "Text"
                : fieldType === "number"
                ? "Number"
                : fieldType === "colour"
                ? "Colour"
                : fieldType === "select"
                ? "Select"
                : fieldType === "keycapseq"
                ? "Keycaps"
                : "Rich Text"}{" "}
              settings
            </Label>

          {fieldType === "text" && (
            <TextConfigForm value={textConfig} onChange={setTextConfig} />
          )}
          {fieldType === "number" && (
            <NumberConfigForm value={numberConfig} onChange={setNumberConfig} />
          )}
          {fieldType === "colour" && (
            <ColourConfigForm
              productId={productId}
              value={colourConfig}
              onChange={setColourConfig}
            />
          )}
          {fieldType === "select" && (
            <SelectConfigForm
              value={selectConfig}
              onChange={setSelectConfig}
              fieldId={mode === "edit" ? initialField?.id : undefined}
              productId={productId}
              productSlug={productSlug}
              onSaveFieldFirst={mode === "add" ? saveAndGetFieldId : undefined}
            />
          )}
          {/* Quick task 260430-icx — Quill rich-text editor for textarea fields. */}
          {fieldType === "textarea" && (
            <NovelRichTextEditor
              value={textareaConfig.html ?? ""}
              onChange={(html) => setTextareaConfig({ html })}
            />
          )}
          {/* Phase 25 (25-05) — keycapseq letter constraints + icon allow-list. */}
          {fieldType === "keycapseq" && (
            <KeycapSeqConfigForm
              value={keycapSeqConfig}
              onChange={setKeycapSeqConfig}
            />
          )}
          </div>
        </>
      )}

      {/* Footer buttons */}
      <div className="flex justify-end gap-2 pt-1">
        <Button
          type="button"
          variant="outline"
          onClick={onCancel}
          disabled={pending}
        >
          Cancel
        </Button>
        <Button
          type="button"
          onClick={handleSave}
          disabled={pending || !fieldType}
          className="min-h-[44px]"
          style={{ backgroundColor: BRAND.green, color: "white" }}
        >
          {pending ? "Saving…" : mode === "add" ? "Add field" : "Save changes"}
        </Button>
      </div>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Main modal — wraps ConfigFieldFormBody in a Dialog.
// Used for non-locked fields (admin-added extras).
// ---------------------------------------------------------------------------

export function ConfigFieldModal({
  open,
  onOpenChange,
  productId,
  mode,
  initialField,
  onSaved,
  productSlug,
}: Props) {
  const handleOpenChange = (v: boolean) => {
    onOpenChange(v);
  };

  return (
    <Dialog open={open} onOpenChange={handleOpenChange}>
      <DialogContent className="max-w-[560px] w-[94vw] p-6">
        <DialogHeader>
          <DialogTitle>
            {mode === "add" ? "Add config field" : `Edit field: ${initialField?.label}`}
          </DialogTitle>
          <DialogDescription className="text-sm">
            {mode === "add"
              ? "Choose a field type, then configure it."
              : "Update the field settings below."}
          </DialogDescription>
        </DialogHeader>

        <ConfigFieldFormBody
          productId={productId}
          mode={mode}
          initialField={initialField}
          productSlug={productSlug}
          onSaved={async (savedField) => {
            await onSaved(savedField);
            onOpenChange(false);
          }}
          onCancel={() => onOpenChange(false)}
        />
      </DialogContent>
    </Dialog>
  );
}
