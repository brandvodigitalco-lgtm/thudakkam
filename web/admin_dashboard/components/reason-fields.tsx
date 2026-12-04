"use client";

import { FormField, Select, Textarea, useI18n } from "@thudakkam/shared/components";

import { REASON_CODES } from "./access";

export function ReasonFields({ code, text, onCode, onText }: { code: string; text: string; onCode: (v: string) => void; onText: (v: string) => void }) {
  const { t } = useI18n();
  return (
    <>
      <FormField label={t("admin.reasonCode")}>
        <Select value={code} onChange={(e) => onCode(e.target.value)} required>
          {REASON_CODES.map((c) => (
            <option key={c} value={c}>{t(`admin.reason_${c}`)}</option>
          ))}
        </Select>
      </FormField>
      <FormField label={t("admin.reasonText")} optionalLabel={t("common.optional")}>
        <Textarea value={text} onChange={(e) => onText(e.target.value)} maxLength={2000} className="min-h-20" />
      </FormField>
    </>
  );
}
