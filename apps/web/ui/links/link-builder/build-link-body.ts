import { LinkFormData } from "./link-builder-provider";

export function buildLinkBody({ data }: { data: LinkFormData }) {
  // Strip the legacy tagId and monitoring results from editor submissions.
  const {
    user,
    tags,
    tagId,
    folderId,
    healthStatus,
    lastCheckedAt,
    lastStatusCode,
    ...rest
  }: LinkFormData & { tagId?: string | null } = data;

  return {
    ...rest,

    // Map tags to tagIds
    tagIds: tags.map(({ id }) => id),

    // Replace "unsorted" folder ID w/ null
    folderId: folderId === "unsorted" ? null : folderId,

    // Manually reset empty strings to null
    expiredUrl: rest.expiredUrl || null,
    ios: rest.ios || null,
    android: rest.android || null,
    externalId: rest.externalId || null,
    tenantId: rest.tenantId || null,
  };
}
