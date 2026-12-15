"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { toast } from "sonner";
import { useLocale } from "next-intl";
import { ImagePlus, Loader2, Pencil, Plus, ShieldAlert, Trash2 } from "lucide-react";

import { useCan } from "@/hooks/use-can";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { Textarea } from "@/components/ui/textarea";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { formatMinor } from "@/lib/payments/format";
import { uploadAccountMedia, MEDIA_MAX_BYTES_BY_KIND } from "@/lib/storage/upload-media";
import { cn } from "@/lib/utils";
import { useOrdersT } from "@/hooks/use-orders-t";
import { useAccountPlan } from "@/hooks/use-account-plan";
import { presetFor } from "@/lib/platform/presets";
import { looksLikeMedicine } from "@/lib/ordering/medicine";

interface Category {
  id: string;
  name: string;
  description: string;
  sort_order: number;
  is_active: boolean;
}

interface Item {
  id: string;
  category_id: string;
  name: string;
  description: string;
  price_minor: number;
  image_url: string | null;
  options: { label: string; choices: { name: string; extra_minor: number }[] } | null;
  sort_order: number;
  is_active: boolean;
  is_medicine: boolean;
  stock_qty: number | null;
}

interface ChoiceDraft {
  key: number;
  name: string;
  extra: string;
}

/** WhatsApp lists hold 10 rows, and a choice name must fit a 20-character button. */
const MAX_CHOICES = 10;
const CHOICE_NAME_MAX = 20;

interface Settings {
  is_enabled: boolean;
  business_name: string;
  welcome_text: string;
  trigger_keywords: string[];
  currency: string;
  delivery_enabled: boolean;
  pickup_enabled: boolean;
  delivery_fee_minor: number;
  cash_enabled: boolean;
  online_enabled: boolean;
  upsell_item_id: string | null;
  upsell_text: string;
  review_url: string;
  default_ready_minutes: number;
  timezone: string;
  opening_hours: Partial<Record<Day, [string, string][]>> | null;
  closed_message: string;
  business_phone: string;
  business_address: string;
  receipt_footer: string;
  receipt_whatsapp: boolean;
}

const DAYS = ["mon", "tue", "wed", "thu", "fri", "sat", "sun"] as const;
type Day = (typeof DAYS)[number];
type DayHours = { open: boolean; from: string; to: string };

function timeZones(current: string): string[] {
  let all: string[] = [];
  try {
    all = (Intl as unknown as { supportedValuesOf?: (k: string) => string[] }).supportedValuesOf?.("timeZone") ?? [];
  } catch {
    all = [];
  }
  return [...new Set([current, "UTC", ...all])];
}

function toDayHours(h: Settings["opening_hours"]): Record<Day, DayHours> {
  return Object.fromEntries(
    DAYS.map((d) => {
      const span = h?.[d]?.[0];
      return [d, span ? { open: true, from: span[0], to: span[1] } : { open: !h, from: "09:00", to: "22:00" }];
    }),
  ) as Record<Day, DayHours>;
}

const CURRENCIES = ["USD", "GHS", "NGN", "KES", "ZAR", "XOF", "EUR", "GBP", "AED", "CAD"];
/** WhatsApp shows at most 10 rows in a list: 10 categories, and 9 items plus "Back to menu". */
const MAX_CATEGORIES_SHOWN = 10;
const MAX_ITEMS_SHOWN = 9;

async function send(url: string, method: string, body?: unknown) {
  const res = await fetch(url, {
    method,
    headers: { "Content-Type": "application/json" },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const json = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(json.error ?? "Request failed");
  return json;
}

const minorToInput = (m: number) => (m / 100).toFixed(2).replace(/\.00$/, "");

export default function MenuPage() {
  const t = useOrdersT("menu");
  const plan = useAccountPlan();
  const noMedicines = presetFor(plan?.business_type).noMedicines === true;
  const canEdit = useCan("edit-settings");
  const [tab, setTab] = useState<"menu" | "settings">("menu");
  const [categories, setCategories] = useState<Category[] | null>(null);
  const [items, setItems] = useState<Item[]>([]);
  const [settings, setSettings] = useState<Settings | null>(null);
  const [payments, setPayments] = useState<{ currency: string } | null>(null);
  const [catDialog, setCatDialog] = useState<Partial<Category> | null>(null);
  const [itemDialog, setItemDialog] = useState<Partial<Item> | null>(null);

  const load = useCallback(async () => {
    try {
      const [menuRes, setRes] = await Promise.all([fetch("/api/ordering/menu"), fetch("/api/ordering/settings")]);
      const menu = await menuRes.json();
      const s = await setRes.json();
      if (!menuRes.ok || !setRes.ok) throw new Error();
      setCategories(menu.categories);
      setItems(menu.items);
      setSettings(s.data);
      setPayments(s.payments);
    } catch {
      toast.error(t("loadError"));
      setCategories((c) => c ?? []);
    }
  }, [t]);

  useEffect(() => {
     
    void load();
  }, [load]);

  const currency = settings?.currency ?? "USD";
  const byCategory = useMemo(() => {
    const map = new Map<string, Item[]>();
    for (const i of items) map.set(i.category_id, [...(map.get(i.category_id) ?? []), i]);
    return map;
  }, [items]);

  async function removeCategory(c: Category) {
    const n = byCategory.get(c.id)?.length ?? 0;
    if (!window.confirm(n ? t("deleteCategoryWithItems", { name: c.name, count: n }) : t("deleteCategory", { name: c.name }))) return;
    try {
      await send(`/api/ordering/categories/${c.id}`, "DELETE");
      await load();
    } catch (e) {
      toast.error((e as Error).message);
    }
  }

  async function removeItem(i: Item) {
    if (!window.confirm(t("deleteItem", { name: i.name }))) return;
    try {
      await send(`/api/ordering/items/${i.id}`, "DELETE");
      await load();
    } catch (e) {
      toast.error((e as Error).message);
    }
  }

  async function toggleItem(i: Item, active: boolean) {
    setItems((prev) => prev.map((x) => (x.id === i.id ? { ...x, is_active: active } : x)));
    try {
      await send(`/api/ordering/items/${i.id}`, "PATCH", { is_active: active });
    } catch (e) {
      toast.error((e as Error).message);
      await load();
    }
  }

  if (categories === null || settings === null) {
    return (
      <div className="flex h-64 items-center justify-center">
        <Loader2 className="h-6 w-6 animate-spin text-muted-foreground" />
      </div>
    );
  }

  const activeCats = categories.filter((c) => c.is_active);

  return (
    <div className="space-y-6 p-6">
      <header>
        <div className="flex flex-wrap items-end justify-between gap-3">
          <div>
            <h1 className="text-2xl font-semibold text-foreground">{t("title")}</h1>
            <p className="mt-1 max-w-2xl text-sm text-muted-foreground">{t("description")}</p>
          </div>
          <span
            className={cn(
              "rounded-full border px-2.5 py-1 text-xs font-semibold",
              settings.is_enabled
                ? "border-status-good/40 bg-status-good/10 text-status-good"
                : "border-border bg-muted text-muted-foreground",
            )}
          >
            {settings.is_enabled ? t("statusOn") : t("statusOff")}
          </span>
        </div>
        {noMedicines && (
          <div
            role="note"
            className="mt-4 flex max-w-2xl gap-3 rounded-lg border border-status-warning/40 bg-status-warning/10 p-3 text-sm"
          >
            <ShieldAlert className="mt-0.5 h-4 w-4 shrink-0 text-status-warning" aria-hidden />
            <div>
              <p className="font-semibold text-foreground">{t("noMedicinesTitle")}</p>
              <p className="mt-0.5 text-muted-foreground">{t("noMedicinesBody")}</p>
            </div>
          </div>
        )}
        <div role="tablist" className="inline-flex rounded-lg border border-border bg-muted p-0.5">
          {(["menu", "settings"] as const).map((k) => (
            <button
              key={k}
              role="tab"
              type="button"
              aria-selected={tab === k}
              onClick={() => setTab(k)}
              className={cn(
                "rounded-md px-3 py-1.5 text-sm font-medium transition-colors",
                tab === k ? "bg-background text-foreground shadow-sm" : "text-muted-foreground hover:text-foreground",
              )}
            >
              {k === "menu" ? t("tabMenu") : t("tabSettings")}
            </button>
          ))}
        </div>
      </header>

      {tab === "menu" ? (
        <div className="space-y-4">
          {activeCats.length > MAX_CATEGORIES_SHOWN && (
            <p className="text-sm text-status-warning">{t("tooManyCategories", { max: MAX_CATEGORIES_SHOWN })}</p>
          )}
          {categories.length === 0 ? (
            <div className="rounded-xl border border-dashed border-border p-10 text-center">
              <p className="font-medium text-foreground">{t("emptyTitle")}</p>
              <p className="mt-1 text-sm text-muted-foreground">{t("emptyBody")}</p>
              {canEdit && (
                <Button className="mt-4" onClick={() => setCatDialog({ name: "", description: "", is_active: true })}>
                  <Plus className="h-4 w-4" />
                  {t("addCategory")}
                </Button>
              )}
            </div>
          ) : (
            <>
              {categories.map((c) => {
                const list = byCategory.get(c.id) ?? [];
                const shown = list.filter((i) => i.is_active).length;
                return (
                  <section key={c.id} className="rounded-xl border border-border bg-card">
                    <div className="flex flex-wrap items-center gap-3 border-b border-border px-4 py-3">
                      <div className="min-w-0 flex-1">
                        <h2 className="flex items-center gap-2 font-semibold text-foreground">
                          {c.name}
                          {!c.is_active && (
                            <span className="rounded-full bg-muted px-2 py-0.5 text-[11px] font-medium text-muted-foreground">
                              {t("hidden")}
                            </span>
                          )}
                        </h2>
                        {c.description && <p className="text-sm text-muted-foreground">{c.description}</p>}
                        {shown > MAX_ITEMS_SHOWN && (
                          <p className="text-xs text-status-warning">{t("tooManyItems", { max: MAX_ITEMS_SHOWN })}</p>
                        )}
                      </div>
                      {canEdit && (
                        <div className="flex items-center gap-1">
                          <Button
                            size="sm"
                            variant="outline"
                            onClick={() => setItemDialog({ category_id: c.id, name: "", description: "", is_active: true, image_url: null })}
                          >
                            <Plus className="h-3.5 w-3.5" />
                            {t("addItem")}
                          </Button>
                          <Button size="icon-sm" variant="ghost" onClick={() => setCatDialog(c)} aria-label={t("editCategoryAria", { name: c.name })}>
                            <Pencil className="h-3.5 w-3.5" />
                          </Button>
                          <Button size="icon-sm" variant="ghost" onClick={() => removeCategory(c)} aria-label={t("deleteCategoryAria", { name: c.name })}>
                            <Trash2 className="h-3.5 w-3.5" />
                          </Button>
                        </div>
                      )}
                    </div>
                    {list.length === 0 ? (
                      <p className="px-4 py-5 text-sm text-muted-foreground">{t("noItems")}</p>
                    ) : (
                      <ul className="divide-y divide-border">
                        {list.map((i) => (
                          <li key={i.id} className={cn("flex items-center gap-3 px-4 py-3", !i.is_active && "opacity-60")}>
                            <div className="h-14 w-14 shrink-0 overflow-hidden rounded-md bg-muted">
                              {i.image_url ? (
                                // eslint-disable-next-line @next/next/no-img-element
                                <img src={i.image_url} alt="" className="h-full w-full object-cover" />
                              ) : (
                                <div className="flex h-full w-full items-center justify-center text-muted-foreground">
                                  <ImagePlus className="h-5 w-5" />
                                </div>
                              )}
                            </div>
                            <div className="min-w-0 flex-1">
                              <p className="font-medium text-foreground">{i.name}</p>
                              {i.is_medicine && (
                                <p className="text-xs font-medium text-status-warning">{t("medicineBadge")}</p>
                              )}
                              {i.stock_qty !== null && i.stock_qty !== undefined && (
                                <p className={cn("text-xs font-medium", i.stock_qty === 0 ? "text-destructive" : "text-muted-foreground")}>
                                  {i.stock_qty === 0 ? t("soldOut") : t("inStock", { n: i.stock_qty })}
                                </p>
                              )}
                              {i.description && <p className="truncate text-sm text-muted-foreground">{i.description}</p>}
                              {i.options && (
                                <p className="truncate text-xs text-muted-foreground">
                                  {i.options.choices.map((c) => c.name).join(", ")}
                                </p>
                              )}
                            </div>
                            <p className="shrink-0 font-semibold tabular-nums text-foreground">{formatMinor(i.price_minor, currency)}</p>
                            {canEdit && (
                              <div className="flex shrink-0 items-center gap-1">
                                <Switch
                                  checked={i.is_active}
                                  disabled={i.is_medicine}
                                  onCheckedChange={(v) => toggleItem(i, v)}
                                  aria-label={t("availableAria", { name: i.name })}
                                />
                                <Button size="icon-sm" variant="ghost" onClick={() => setItemDialog(i)} aria-label={t("editItemAria", { name: i.name })}>
                                  <Pencil className="h-3.5 w-3.5" />
                                </Button>
                                <Button size="icon-sm" variant="ghost" onClick={() => removeItem(i)} aria-label={t("deleteItemAria", { name: i.name })}>
                                  <Trash2 className="h-3.5 w-3.5" />
                                </Button>
                              </div>
                            )}
                          </li>
                        ))}
                      </ul>
                    )}
                  </section>
                );
              })}
              {canEdit && (
                <Button variant="outline" onClick={() => setCatDialog({ name: "", description: "", is_active: true })}>
                  <Plus className="h-4 w-4" />
                  {t("addCategory")}
                </Button>
              )}
            </>
          )}
        </div>
      ) : (
        <SettingsForm
          initial={settings}
          items={items}
          payments={payments}
          canEdit={canEdit}
          onSaved={(s) => setSettings(s)}
        />
      )}

      {catDialog && (
        <CategoryDialog value={catDialog} onClose={() => setCatDialog(null)} onSaved={load} />
      )}
      {itemDialog && (
        <ItemDialog
          value={itemDialog}
          categories={categories}
          currency={currency}
          medicineSwitch={noMedicines}
          onClose={() => setItemDialog(null)}
          onSaved={load}
        />
      )}
    </div>
  );
}

function Counter({ value, max }: { value: string; max: number }) {
  const n = Array.from(value).length;
  return <span className={cn("text-xs tabular-nums", n > max ? "text-status-critical" : "text-muted-foreground")}>{n}/{max}</span>;
}

function CategoryDialog({
  value,
  onClose,
  onSaved,
}: {
  value: Partial<Category>;
  onClose: () => void;
  onSaved: () => Promise<void>;
}) {
  const t = useOrdersT("menu");
  const [name, setName] = useState(value.name ?? "");
  const [description, setDescription] = useState(value.description ?? "");
  const [active, setActive] = useState(value.is_active ?? true);
  const [saving, setSaving] = useState(false);

  async function save() {
    setSaving(true);
    try {
      const body = { name, description, is_active: active };
      if (value.id) await send(`/api/ordering/categories/${value.id}`, "PATCH", body);
      else await send("/api/ordering/categories", "POST", body);
      await onSaved();
      onClose();
    } catch (e) {
      toast.error((e as Error).message);
    } finally {
      setSaving(false);
    }
  }

  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="bg-popover text-popover-foreground sm:max-w-md">
        <DialogHeader>
          <DialogTitle>{value.id ? t("editCategory") : t("newCategory")}</DialogTitle>
          <DialogDescription>{t("categoryHint")}</DialogDescription>
        </DialogHeader>
        <div className="space-y-4">
          <div className="space-y-1.5">
            <div className="flex justify-between">
              <Label htmlFor="cat-name">{t("name")}</Label>
              <Counter value={name} max={24} />
            </div>
            <Input id="cat-name" value={name} onChange={(e) => setName(e.target.value)} placeholder={t("categoryNamePlaceholder")} />
          </div>
          <div className="space-y-1.5">
            <div className="flex justify-between">
              <Label htmlFor="cat-desc">{t("descriptionLabel")}</Label>
              <Counter value={description} max={72} />
            </div>
            <Input id="cat-desc" value={description} onChange={(e) => setDescription(e.target.value)} placeholder={t("categoryDescPlaceholder")} />
          </div>
          <label className="flex items-center justify-between gap-3 rounded-md border border-border p-3">
            <span className="text-sm">{t("showCategory")}</span>
            <Switch checked={active} onCheckedChange={setActive} />
          </label>
        </div>
        <DialogFooter>
          <Button variant="ghost" onClick={onClose} disabled={saving}>{t("cancel")}</Button>
          <Button onClick={save} disabled={saving || !name.trim()}>
            {saving && <Loader2 className="h-4 w-4 animate-spin" />}
            {t("save")}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function ItemDialog({
  value,
  categories,
  currency,
  medicineSwitch,
  onClose,
  onSaved,
}: {
  value: Partial<Item>;
  categories: Category[];
  currency: string;
  /** Pharmacies mark medicines, which are never offered in WhatsApp. */
  medicineSwitch: boolean;
  onClose: () => void;
  onSaved: () => Promise<void>;
}) {
  const t = useOrdersT("menu");
  const [categoryId, setCategoryId] = useState(value.category_id ?? categories[0]?.id ?? "");
  const [name, setName] = useState(value.name ?? "");
  const [description, setDescription] = useState(value.description ?? "");
  const [price, setPrice] = useState(value.price_minor ? minorToInput(value.price_minor) : "");
  const [imageUrl, setImageUrl] = useState<string | null>(value.image_url ?? null);
  const [active, setActive] = useState(value.is_active ?? true);
  const [medicine, setMedicine] = useState(value.is_medicine ?? false);
  const [stock, setStock] = useState(value.stock_qty === null || value.stock_qty === undefined ? "" : String(value.stock_qty));
  const suspect = medicineSwitch && !medicine && looksLikeMedicine(name, description);
  const markMedicine = (v: boolean) => {
    setMedicine(v);
    if (v) setActive(false);
  };
  const [choiceLabel, setChoiceLabel] = useState(value.options?.label ?? "");
  const nextKey = useRef(0);
  const [choices, setChoices] = useState<ChoiceDraft[]>(() =>
    (value.options?.choices ?? []).map((c) => ({
      key: nextKey.current++,
      name: c.name,
      extra: c.extra_minor ? minorToInput(c.extra_minor) : "",
    })),
  );
  const [uploading, setUploading] = useState(false);
  const [saving, setSaving] = useState(false);
  const fileRef = useRef<HTMLInputElement>(null);

  const addChoice = () =>
    setChoices((cs) => (cs.length >= MAX_CHOICES ? cs : [...cs, { key: nextKey.current++, name: "", extra: "" }]));
  const editChoice = (key: number, patch: Partial<ChoiceDraft>) =>
    setChoices((cs) => cs.map((c) => (c.key === key ? { ...c, ...patch } : c)));
  const removeChoice = (key: number) => setChoices((cs) => cs.filter((c) => c.key !== key));

  async function onFile(file: File | undefined) {
    if (!file) return;
    if (!["image/jpeg", "image/png"].includes(file.type)) return toast.error(t("photoType"));
    if (file.size > MEDIA_MAX_BYTES_BY_KIND.image) return toast.error(t("photoSize"));
    setUploading(true);
    try {
      const { mediaUrl } = await uploadAccountMedia("flow-media", file);
      setImageUrl(mediaUrl);
    } catch (e) {
      toast.error((e as Error).message);
    } finally {
      setUploading(false);
    }
  }

  async function save() {
    setSaving(true);
    try {
      const filled = choices.filter((c) => c.name.trim());
      const options = filled.length
        ? { label: choiceLabel, choices: filled.map((c) => ({ name: c.name, extra: c.extra || "0" })) }
        : null;
      const body = { category_id: categoryId, name, description, price, image_url: imageUrl, options, is_active: active && !medicine, is_medicine: medicine, stock_qty: stock.trim() === "" ? null : stock.trim() };
      if (value.id) await send(`/api/ordering/items/${value.id}`, "PATCH", body);
      else await send("/api/ordering/items", "POST", body);
      await onSaved();
      onClose();
    } catch (e) {
      toast.error((e as Error).message);
    } finally {
      setSaving(false);
    }
  }

  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="max-h-[90dvh] overflow-y-auto bg-popover text-popover-foreground sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>{value.id ? t("editItem") : t("newItem")}</DialogTitle>
          <DialogDescription>{t("itemHint")}</DialogDescription>
        </DialogHeader>
        <div className="space-y-4">
          <div className="flex gap-4">
            <button
              type="button"
              onClick={() => fileRef.current?.click()}
              disabled={uploading}
              className="flex h-24 w-24 shrink-0 items-center justify-center overflow-hidden rounded-lg border border-dashed border-border bg-muted text-muted-foreground hover:border-primary/50"
              aria-label={imageUrl ? t("changePhoto") : t("addPhoto")}
            >
              {uploading ? (
                <Loader2 className="h-5 w-5 animate-spin" />
              ) : imageUrl ? (
                // eslint-disable-next-line @next/next/no-img-element
                <img src={imageUrl} alt="" className="h-full w-full object-cover" />
              ) : (
                <ImagePlus className="h-6 w-6" />
              )}
            </button>
            <input
              ref={fileRef}
              type="file"
              accept="image/jpeg,image/png"
              className="hidden"
              onChange={(e) => onFile(e.target.files?.[0])}
            />
            <div className="flex-1 space-y-1 text-sm">
              <p className="font-medium text-foreground">{t("photo")}</p>
              <p className="text-muted-foreground">{t("photoHint")}</p>
              {imageUrl && (
                <button type="button" onClick={() => setImageUrl(null)} className="text-xs text-muted-foreground underline underline-offset-2 hover:text-foreground">
                  {t("removePhoto")}
                </button>
              )}
            </div>
          </div>
          <div className="grid gap-4 sm:grid-cols-2">
            <div className="space-y-1.5">
              <Label htmlFor="item-cat">{t("category")}</Label>
              <select
                id="item-cat"
                value={categoryId}
                onChange={(e) => setCategoryId(e.target.value)}
                className="h-8 w-full rounded-lg border border-input bg-transparent px-2.5 text-sm"
              >
                {categories.map((c) => (
                  <option key={c.id} value={c.id}>{c.name}</option>
                ))}
              </select>
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="item-price">{t("price", { currency })}</Label>
              <Input id="item-price" inputMode="decimal" value={price} onChange={(e) => setPrice(e.target.value)} placeholder="9.50" />
            </div>
          </div>
          <div className="space-y-1.5">
            <div className="flex justify-between">
              <Label htmlFor="item-name">{t("name")}</Label>
              <Counter value={name} max={24} />
            </div>
            <Input id="item-name" value={name} onChange={(e) => setName(e.target.value)} placeholder={t("itemNamePlaceholder")} />
          </div>
          <div className="space-y-1.5">
            <div className="flex justify-between">
              <Label htmlFor="item-desc">{t("descriptionLabel")}</Label>
              <Counter value={description} max={60} />
            </div>
            <Input id="item-desc" value={description} onChange={(e) => setDescription(e.target.value)} placeholder={t("itemDescPlaceholder")} />
          </div>
          <fieldset className="space-y-3 rounded-md border border-border p-3">
            <legend className="px-1 text-sm font-medium text-foreground">{t("choices")}</legend>
            <p className="text-xs text-muted-foreground">{t("choicesHint")}</p>
            {choices.length > 0 && (
              <>
                <div className="space-y-1.5">
                  <Label htmlFor="choice-label">{t("choiceQuestion")}</Label>
                  <Input
                    id="choice-label"
                    value={choiceLabel}
                    maxLength={60}
                    onChange={(e) => setChoiceLabel(e.target.value)}
                    placeholder={t("choiceQuestionPlaceholder")}
                  />
                </div>
                <ul className="space-y-2">
                  {choices.map((c, idx) => (
                    <li key={c.key} className="flex items-center gap-2">
                      <Input
                        value={c.name}
                        onChange={(e) => editChoice(c.key, { name: e.target.value })}
                        placeholder={t("choiceNamePlaceholder")}
                        aria-label={t("choiceNameAria", { n: idx + 1 })}
                        aria-invalid={Array.from(c.name).length > CHOICE_NAME_MAX}
                        className="flex-1"
                      />
                      <Input
                        value={c.extra}
                        inputMode="decimal"
                        onChange={(e) => editChoice(c.key, { extra: e.target.value })}
                        placeholder="+0"
                        aria-label={t("choiceExtraAria", { n: idx + 1, currency })}
                        className="w-24"
                      />
                      <Button
                        size="icon-sm"
                        variant="ghost"
                        onClick={() => removeChoice(c.key)}
                        aria-label={t("removeChoiceAria", { n: idx + 1 })}
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </Button>
                    </li>
                  ))}
                </ul>
              </>
            )}
            {choices.length < MAX_CHOICES && (
              <Button type="button" size="sm" variant="outline" onClick={addChoice}>
                <Plus className="h-3.5 w-3.5" />
                {t("addChoice")}
              </Button>
            )}
          </fieldset>
          {medicineSwitch && (
            <div className="space-y-2">
              <label className="flex items-center justify-between gap-3 rounded-md border border-border p-3">
                <span>
                  <span className="block text-sm">{t("isMedicine")}</span>
                  <span className="block text-xs text-muted-foreground">{t("isMedicineHint")}</span>
                </span>
                <Switch checked={medicine} onCheckedChange={markMedicine} />
              </label>
              {suspect && (
                <div role="note" className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-status-warning/40 bg-status-warning/10 p-3 text-sm">
                  <span className="text-foreground">{t("looksLikeMedicine")}</span>
                  <Button type="button" size="sm" variant="outline" onClick={() => markMedicine(true)}>
                    {t("markAsMedicine")}
                  </Button>
                </div>
              )}
            </div>
          )}
          <div className="space-y-1.5">
            <Label htmlFor="item-stock">{t("stock")}</Label>
            <Input
              id="item-stock"
              inputMode="numeric"
              value={stock}
              onChange={(e) => setStock(e.target.value.replace(/[^0-9]/g, ""))}
              placeholder={t("stockPlaceholder")}
              className="w-36"
            />
            <p className="text-xs text-muted-foreground">{t("stockHint")}</p>
          </div>
          <label className="flex items-center justify-between gap-3 rounded-md border border-border p-3">
            <span>
              <span className="block text-sm">{t("available")}</span>
              {medicine && <span className="block text-xs text-muted-foreground">{t("medicineNeverOffered")}</span>}
            </span>
            <Switch checked={active && !medicine} disabled={medicine} onCheckedChange={setActive} />
          </label>
        </div>
        <DialogFooter>
          <Button variant="ghost" onClick={onClose} disabled={saving}>{t("cancel")}</Button>
          <Button onClick={save} disabled={saving || uploading || !name.trim() || !price.trim() || !categoryId}>
            {saving && <Loader2 className="h-4 w-4 animate-spin" />}
            {t("save")}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function SettingsForm({
  initial,
  items,
  payments,
  canEdit,
  onSaved,
}: {
  initial: Settings;
  items: Item[];
  payments: { currency: string } | null;
  canEdit: boolean;
  onSaved: (s: Settings) => void;
}) {
  const t = useOrdersT("settings");
  const [s, setS] = useState(initial);
  const [keywords, setKeywords] = useState(initial.trigger_keywords.join(", "));
  const [fee, setFee] = useState(minorToInput(initial.delivery_fee_minor));
  const [saving, setSaving] = useState(false);
  const [useHours, setUseHours] = useState(initial.opening_hours !== null);
  const [week, setWeek] = useState(() => toDayHours(initial.opening_hours));
  const locale = useLocale();
  const zones = useMemo(() => timeZones(initial.timezone), [initial.timezone]);
  const browserZone = useMemo(() => {
    try {
      return Intl.DateTimeFormat().resolvedOptions().timeZone;
    } catch {
      return "";
    }
  }, []);
  const dayName = (i: number) =>
    new Intl.DateTimeFormat(locale, { weekday: "long", timeZone: "UTC" }).format(new Date(Date.UTC(2026, 11, 14 + i)));
  const setDay = (d: Day, patch: Partial<DayHours>) => setWeek((w) => ({ ...w, [d]: { ...w[d], ...patch } }));
  const set = <K extends keyof Settings>(k: K, v: Settings[K]) => setS((prev) => ({ ...prev, [k]: v }));
  const onlineBlocked = !payments || payments.currency !== s.currency;

  async function save() {
    setSaving(true);
    try {
      const json = await send("/api/ordering/settings", "PUT", {
        ...s,
        trigger_keywords: keywords.split(","),
        delivery_fee: fee,
        opening_hours: useHours
          ? Object.fromEntries(DAYS.map((d) => [d, week[d].open ? [[week[d].from, week[d].to]] : []]))
          : null,
      });
      onSaved(json.data);
      setS(json.data);
      toast.success(t("saved"));
    } catch (e) {
      toast.error((e as Error).message);
    } finally {
      setSaving(false);
    }
  }

  const row = "flex items-center justify-between gap-4 rounded-md border border-border p-3";
  return (
    <fieldset disabled={!canEdit} className="max-w-2xl space-y-6">
      {!canEdit && <p className="text-sm text-muted-foreground">{t("readOnly")}</p>}

      <label className={row}>
        <span>
          <span className="block text-sm font-medium text-foreground">{t("enabled")}</span>
          <span className="block text-xs text-muted-foreground">{t("enabledHint")}</span>
        </span>
        <Switch checked={s.is_enabled} onCheckedChange={(v) => set("is_enabled", v)} />
      </label>

      <section className="space-y-4">
        <h2 className="text-sm font-semibold text-foreground">{t("welcomeTitle")}</h2>
        <div className="space-y-1.5">
          <Label htmlFor="biz">{t("businessName")}</Label>
          <Input id="biz" value={s.business_name} onChange={(e) => set("business_name", e.target.value)} placeholder={t("businessNamePlaceholder")} />
        </div>
        <div className="space-y-1.5">
          <Label htmlFor="welcome">{t("welcomeText")}</Label>
          <Textarea id="welcome" rows={3} value={s.welcome_text} onChange={(e) => set("welcome_text", e.target.value)} placeholder={t("welcomePlaceholder")} />
          <p className="text-xs text-muted-foreground">{t("welcomeHint")}</p>
        </div>
        <div className="space-y-1.5">
          <Label htmlFor="kw">{t("keywords")}</Label>
          <Input id="kw" value={keywords} onChange={(e) => setKeywords(e.target.value)} />
          <p className="text-xs text-muted-foreground">{t("keywordsHint")}</p>
        </div>
      </section>

      <section className="space-y-3">
        <h2 className="text-sm font-semibold text-foreground">{t("fulfilmentTitle")}</h2>
        <label className={row}>
          <span className="text-sm">{t("delivery")}</span>
          <Switch checked={s.delivery_enabled} onCheckedChange={(v) => set("delivery_enabled", v)} />
        </label>
        {s.delivery_enabled && (
          <div className="space-y-1.5 pl-1">
            <Label htmlFor="fee">{t("deliveryFee", { currency: s.currency })}</Label>
            <Input id="fee" inputMode="decimal" className="max-w-40" value={fee} onChange={(e) => setFee(e.target.value)} />
          </div>
        )}
        <label className={row}>
          <span className="text-sm">{t("pickup")}</span>
          <Switch checked={s.pickup_enabled} onCheckedChange={(v) => set("pickup_enabled", v)} />
        </label>
        <div className="space-y-1.5">
          <Label htmlFor="ready">{t("readyMinutes")}</Label>
          <Input
            id="ready"
            type="number"
            min={1}
            max={240}
            className="max-w-40"
            value={s.default_ready_minutes}
            onChange={(e) => set("default_ready_minutes", Number(e.target.value))}
          />
          <p className="text-xs text-muted-foreground">{t("readyMinutesHint")}</p>
        </div>
      </section>

      <section className="space-y-3">
        <h2 className="text-sm font-semibold text-foreground">{t("hoursTitle")}</h2>
        <div className="space-y-1.5">
          <Label htmlFor="tz">{t("timezone")}</Label>
          <select
            id="tz"
            value={s.timezone}
            onChange={(e) => set("timezone", e.target.value)}
            className="h-8 w-full max-w-sm rounded-lg border border-input bg-transparent px-2.5 text-sm"
          >
            {zones.map((z) => (
              <option key={z} value={z}>{z.replace(/_/g, " ")}</option>
            ))}
          </select>
          <p className="text-xs text-muted-foreground">
            {t("timezoneHint")}
            {browserZone && browserZone !== s.timezone && (
              <>
                {" "}
                <button type="button" className="font-medium text-primary underline underline-offset-2" onClick={() => set("timezone", browserZone)}>
                  {t("useTimezone", { zone: browserZone.replace(/_/g, " ") })}
                </button>
              </>
            )}
          </p>
        </div>
        <label className={row}>
          <span>
            <span className="block text-sm">{t("useHours")}</span>
            <span className="block text-xs text-muted-foreground">{useHours ? t("useHoursOn") : t("useHoursOff")}</span>
          </span>
          <Switch checked={useHours} onCheckedChange={setUseHours} />
        </label>
        {useHours && (
          <div className="divide-y divide-border rounded-md border border-border">
            {DAYS.map((d, i) => (
              <div key={d} className="flex flex-wrap items-center gap-x-3 gap-y-2 px-3 py-2">
                <label className="flex w-36 items-center gap-2 text-sm">
                  <Switch checked={week[d].open} onCheckedChange={(v) => setDay(d, { open: v })} aria-label={t("openOn", { day: dayName(i) })} />
                  {dayName(i)}
                </label>
                {week[d].open ? (
                  <div className="flex items-center gap-2 text-sm">
                    <Input
                      type="time"
                      className="w-28"
                      value={week[d].from}
                      onChange={(e) => setDay(d, { from: e.target.value })}
                      aria-label={t("opensAt", { day: dayName(i) })}
                    />
                    <span className="text-muted-foreground">{t("to")}</span>
                    <Input
                      type="time"
                      className="w-28"
                      value={week[d].to}
                      onChange={(e) => setDay(d, { to: e.target.value })}
                      aria-label={t("closesAt", { day: dayName(i) })}
                    />
                  </div>
                ) : (
                  <span className="text-sm text-muted-foreground">{t("closedAllDay")}</span>
                )}
              </div>
            ))}
          </div>
        )}
        {useHours && <p className="text-xs text-muted-foreground">{t("lateHint")}</p>}
        {useHours && (
          <div className="space-y-1.5">
            <Label htmlFor="closed-msg">{t("closedMessage")}</Label>
            <Textarea
              id="closed-msg"
              rows={2}
              maxLength={300}
              value={s.closed_message}
              onChange={(e) => set("closed_message", e.target.value)}
              placeholder={t("closedMessagePlaceholder")}
            />
            <p className="text-xs text-muted-foreground">{t("closedMessageHint")}</p>
          </div>
        )}
      </section>

      <section className="space-y-3">
        <h2 className="text-sm font-semibold text-foreground">{t("paymentTitle")}</h2>
        <div className="space-y-1.5">
          <Label htmlFor="cur">{t("currency")}</Label>
          <select
            id="cur"
            value={s.currency}
            onChange={(e) => set("currency", e.target.value)}
            className="h-8 w-40 rounded-lg border border-input bg-transparent px-2.5 text-sm"
          >
            {[...new Set([s.currency, ...CURRENCIES])].map((c) => (
              <option key={c} value={c}>{c}</option>
            ))}
          </select>
        </div>
        <label className={row}>
          <span className="text-sm">{t("cash")}</span>
          <Switch checked={s.cash_enabled} onCheckedChange={(v) => set("cash_enabled", v)} />
        </label>
        <label className={row}>
          <span>
            <span className="block text-sm">{t("online")}</span>
            <span className="block text-xs text-muted-foreground">
              {!payments
                ? t("onlineNeedsPaystack")
                : payments.currency !== s.currency
                  ? t("onlineCurrencyMismatch", { currency: payments.currency })
                  : t("onlineHint")}
            </span>
          </span>
          <Switch
            checked={s.online_enabled && !onlineBlocked}
            disabled={onlineBlocked}
            onCheckedChange={(v) => set("online_enabled", v)}
          />
        </label>
      </section>

      <section className="space-y-3">
        <h2 className="text-sm font-semibold text-foreground">{t("upsellTitle")}</h2>
        <p className="text-xs text-muted-foreground">{t("upsellHint")}</p>
        <div className="space-y-1.5">
          <Label htmlFor="upsell">{t("upsellItem")}</Label>
          <select
            id="upsell"
            value={s.upsell_item_id ?? ""}
            onChange={(e) => set("upsell_item_id", e.target.value || null)}
            className="h-8 w-full max-w-sm rounded-lg border border-input bg-transparent px-2.5 text-sm"
          >
            <option value="">{t("upsellNone")}</option>
            {items.filter((i) => !i.is_medicine).map((i) => (
              <option key={i.id} value={i.id}>{i.name} ({formatMinor(i.price_minor, s.currency)})</option>
            ))}
          </select>
        </div>
        {s.upsell_item_id && (
          <div className="space-y-1.5">
            <Label htmlFor="upsell-text">{t("upsellText")}</Label>
            <Input id="upsell-text" value={s.upsell_text} onChange={(e) => set("upsell_text", e.target.value)} placeholder={t("upsellTextPlaceholder")} />
          </div>
        )}
      </section>

      <section className="space-y-3">
        <h2 className="text-sm font-semibold text-foreground">{t("reviewTitle")}</h2>
        <div className="space-y-1.5">
          <Label htmlFor="review">{t("reviewUrl")}</Label>
          <Input id="review" type="url" value={s.review_url} onChange={(e) => set("review_url", e.target.value)} placeholder="https://g.page/r/…/review" />
          <p className="text-xs text-muted-foreground">{t("reviewHint")}</p>
        </div>
      </section>

      <section className="space-y-3">
        <h2 className="text-sm font-semibold text-foreground">{t("receiptTitle")}</h2>
        <p className="text-xs text-muted-foreground">{t("receiptIntro")}</p>
        <div className="space-y-1.5">
          <Label htmlFor="biz-phone">{t("businessPhone")}</Label>
          <Input id="biz-phone" type="tel" className="max-w-xs" value={s.business_phone ?? ""} onChange={(e) => set("business_phone", e.target.value)} placeholder="+233 24 000 0000" />
        </div>
        <div className="space-y-1.5">
          <Label htmlFor="biz-address">{t("businessAddress")}</Label>
          <Input id="biz-address" value={s.business_address ?? ""} onChange={(e) => set("business_address", e.target.value)} placeholder={t("businessAddressPlaceholder")} />
        </div>
        <div className="space-y-1.5">
          <Label htmlFor="receipt-footer">{t("receiptFooter")}</Label>
          <Input id="receipt-footer" value={s.receipt_footer ?? ""} onChange={(e) => set("receipt_footer", e.target.value)} placeholder={t("receiptFooterPlaceholder")} />
          <p className="text-xs text-muted-foreground">{t("receiptFooterHint")}</p>
        </div>
        <label className={row}>
          <span>
            <span className="block text-sm font-medium text-foreground">{t("receiptWhatsapp")}</span>
            <span className="block text-xs text-muted-foreground">{t("receiptWhatsappHint")}</span>
          </span>
          <Switch checked={s.receipt_whatsapp ?? true} onCheckedChange={(v) => set("receipt_whatsapp", v)} />
        </label>
      </section>

      {canEdit && (
        <Button onClick={save} disabled={saving}>
          {saving && <Loader2 className="h-4 w-4 animate-spin" />}
          {t("save")}
        </Button>
      )}
    </fieldset>
  );
}
