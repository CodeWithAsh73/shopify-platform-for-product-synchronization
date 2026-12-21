export function deliveryMessage(code: string | null | undefined): string {
  switch (code) {
    case 'RECREATE_AS_DRAFT': return 'The Shopify product was removed. Send as a draft to recreate it.';
    case 'REMOTE_MISSING': return 'The Shopify product was removed. Send again as a draft.';
    case 'CREATE_UNCONFIRMED': return 'A previous create could not be confirmed. Review the Shopify product before retrying.';
    case 'ACTIVE_PRODUCT': return 'This product is active. Choose its publication to update it.';
    case 'IDENTITY_MISMATCH':
    case 'VARIANT_MISSING': return 'The Shopify mapping needs manual review.';
    case 'SCOPE_MISSING':
    case 'RECONNECT': return 'Check the store connection and Shopify permissions.';
    case 'REVISION_CHANGED': return 'The listing changed. Refresh and send the latest revision.';
    case 'VERIFIED': return 'Verified in Shopify';
    default: return code?.replaceAll('_', ' ') ?? 'Awaiting delivery';
  }
}
