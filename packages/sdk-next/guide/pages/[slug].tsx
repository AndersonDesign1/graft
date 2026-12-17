import type { GetStaticPaths, GetStaticProps } from "next";
import { prepareMdx, type MdxTree } from "@usegraft/sdk-next";
import { MdxContent } from "@usegraft/sdk-next/mdx";
import { graft } from "@/lib/graft";

interface Props {
  title: string;
  tagline: string | null;
  body: MdxTree;
}

export const getStaticPaths: GetStaticPaths = async () => {
  const pages = await graft.listContent("pages");
  return {
    paths: pages.map((page) => ({ params: { slug: page.slug } })),
    fallback: "blocking",
  };
};

export const getStaticProps: GetStaticProps<Props, { slug: string }> = async ({ params }) => {
  const page = await graft.getDocument("pages", params?.slug ?? "");
  if (!page) return { notFound: true };

  return {
    props: {
      title: page.data.title,
      tagline: page.data.tagline ?? null,
      body: prepareMdx(page.body),
    },
  };
};

export default function Page({ title, tagline, body }: Props) {
  return (
    <article>
      <h1>{title}</h1>
      {tagline && <p>{tagline}</p>}
      <MdxContent tree={body} />
    </article>
  );
}
