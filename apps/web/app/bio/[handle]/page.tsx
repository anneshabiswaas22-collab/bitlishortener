import { getPublicBio } from "@/lib/bio/public";
import { BioProfile } from "@/ui/bio/profile";
import { headers } from "next/headers";
import { notFound } from "next/navigation";
import { cache } from "react";

type Props = { params: Promise<{ handle: string }> };
const readPage = cache(async (handle: string) => {
  const page = await getPublicBio(await headers(), handle);
  if (!page) notFound();
  return page;
});

export async function generateMetadata({ params }: Props) {
  const { name, bio, handle } = await readPage((await params).handle);
  const title = `${name} (@${handle})`;
  return {
    title,
    description: bio,
    openGraph: { title, description: bio },
    twitter: { title, description: bio },
  };
}

export default async function PublicBioPage({ params }: Props) {
  const { handle, name, bio, rounded, theme, blocks } = await readPage(
    (await params).handle,
  );
  return (
    <main>
      <BioProfile page={{ handle, name, bio, rounded, theme, blocks }} />
    </main>
  );
}
