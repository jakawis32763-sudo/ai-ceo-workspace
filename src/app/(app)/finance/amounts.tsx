"use client";

import { useState } from "react";
import { Field } from "@/components/forms";

/** Gross / VAT / WHT inputs with optional auto-calculation. Values stay editable. */
export function LedgerAmounts({ defaultGross }: { defaultGross?: number }) {
  const [gross, setGross] = useState(defaultGross ? String(defaultGross) : "");
  const [vatOn, setVatOn] = useState(false);
  const [whtRate, setWhtRate] = useState("0");
  const g = Number(gross.replace(/,/g, "")) || 0;
  const vat = vatOn ? (Math.round(g * 7) / 100).toFixed(2) : "0";
  const wht = (Math.round(g * Number(whtRate)) / 100).toFixed(2);
  const net = g + Number(vat) - Number(wht);
  return (
    <>
      <div>
        <label htmlFor="gross_amount" className="label">Gross amount (THB) <span className="text-lav-400">*</span></label>
        <input id="gross_amount" name="gross_amount" inputMode="decimal" className="input" value={gross} onChange={(e) => setGross(e.target.value)} />
      </div>
      <div className="flex items-end gap-3 pb-2 text-sm text-fog-300">
        <label className="flex items-center gap-2"><input type="checkbox" className="size-4 accent-lav-400" checked={vatOn} onChange={(e) => setVatOn(e.target.checked)} />VAT 7%</label>
        <label className="flex items-center gap-2">WHT
          <select value={whtRate} onChange={(e) => setWhtRate(e.target.value)} className="rounded-md border border-ink-700 bg-ink-850 px-1.5 py-1 text-xs">
            {["0", "1", "2", "3", "5"].map((r) => <option key={r} value={r}>{r}%</option>)}
          </select>
        </label>
      </div>
      <Field key={`v${vat}`} name="vat_amount" label="VAT amount" defaultValue={vat} hint="Only if VAT-registered and stated on the document" />
      <Field key={`w${wht}`} name="wht_amount" label="Withholding tax" defaultValue={wht} hint="As shown on the 50 ทวิ certificate" />
      <p className="text-xs text-fog-400 sm:col-span-2">Net received / paid ≈ <b className="text-fog-100">{net.toLocaleString("th-TH", { minimumFractionDigits: 2 })} ฿</b> (gross + VAT − WHT). Rates are helpers only — confirm with your accountant.</p>
    </>
  );
}
