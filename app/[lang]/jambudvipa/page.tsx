import JambudvipaViewer from "@/components/JambudvipaViewer";

export default async function JambudvipaPage({
  params,
}: {
  params: Promise<{ lang: string }>;
}) {
  const { lang } = await params;

  return (
    <main
      className="fixed inset-x-0 top-16 bottom-0 z-40 overflow-hidden bg-[#020510]"
      data-lang={lang}
    >
      <JambudvipaViewer />
    </main>
  );
}