// The Pages Router: the document is read and its body prepared as a tree in
// getStaticProps, on the server; the page renders the tree on both sides.
// Its browser bundle must carry neither the database nor the Markdown parser.
import type { GetStaticPaths, GetStaticProps } from "next";
import { prepareMdx, type MdxTree } from "@usegraft/sdk-next";
import { MdxContent } from "@usegraft/sdk-next/mdx";
import { graft } from "../../lib/graft";

interface Props {
  title: string;
  body: MdxTree;
}

export const getStaticPaths: GetStaticPaths = async () => ({
  paths: [],
  fallback: "blocking",
});

export const getStaticProps: GetStaticProps<Props, { slug: string }> = async ({ params }) => {
  const page = await graft.getDocument("pages", params?.slug ?? "");
  if (!page) return { notFound: true };
  return {
    props: { title: page.data.title, body: prepareMdx(page.body) },
    revalidate: 60,
  };
};

export default function Page({ title, body }: Props) {
  return (
    <article>
      <h1>{title}</h1>
      <MdxContent tree={body} />
    </article>
  );
}
