import type { ConfigurableProductViewProps } from "@/components/store/configurable-product-view";
import type { KeycapSeqConfig } from "@/lib/config-fields";

/** The 3D page covers clickers made of letters and three colours only. */
export function canBuildIn3D(props: ConfigurableProductViewProps): boolean {
  const { product, fields, onAddToOrder } = props;
  if (onAddToOrder || product.productType !== "keychain") return false;
  const names = fields.filter((f) => f.fieldType === "text" || f.fieldType === "keycapseq");
  const colours = fields.filter((f) => f.fieldType === "colour");
  if (names.length !== 1 || colours.length !== 3 || fields.length !== 4) return false;
  if (colours.some((f) => !f.resolvedColours?.length)) return false;
  if (names[0].fieldType === "keycapseq") {
    return (names[0].config as KeycapSeqConfig).allowedIconIds.length === 0;
  }
  return props.unitField === names[0].id;
}
