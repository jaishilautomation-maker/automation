"use client";

// Shared wiring for the "+ Add new product" option at the end of a product / raw
// material dropdown.
//
//   const adder = useProductAdder("product", (item, mode) => { reload(); select(item.id); });
//   <select onChange={e => { if (adder.intercept(e.target.value)) return; ... }}>
//     ...options...
//     <option value={ADD_NEW_VALUE}>{ADD_NEW_LABEL}</option>
//   </select>
//   {selected?.is_custom && <button onClick={() => adder.openEdit(selected)}>Edit specs</button>}
//   {adder.modal}

import { useCallback, useMemo, useState, type ReactNode } from "react";
import NewProductModal, { type CustomItem } from "@/components/NewProductModal";
import type { CustomKind } from "@/lib/lab-qc/custom-product";

export const ADD_NEW_VALUE = "__add_new_product__";
export const ADD_NEW_LABEL = "+ Add new product";

export interface ProductAdder {
  /** True when `value` is the add-new option: the modal opens and the caller must not change its selection. */
  intercept: (value: string) => boolean;
  openEdit: (item: CustomItem) => void;
  modal: ReactNode;
}

export function useProductAdder(
  kind: CustomKind,
  onSaved: (item: CustomItem, mode: "create" | "edit") => void,
): ProductAdder {
  const [state, setState] = useState<{ item?: CustomItem } | null>(null);

  const intercept = useCallback((value: string) => {
    if (value !== ADD_NEW_VALUE) return false;
    setState({});
    return true;
  }, []);

  const openEdit = useCallback((item: CustomItem) => setState({ item }), []);

  const modal = useMemo(() => {
    if (!state) return null;
    const mode: "create" | "edit" = state.item ? "edit" : "create";
    return (
      <NewProductModal
        kind={kind}
        item={state.item ?? null}
        onClose={() => setState(null)}
        onSaved={saved => { setState(null); onSaved(saved, mode); }}
      />
    );
  }, [state, kind, onSaved]);

  return { intercept, openEdit, modal };
}
