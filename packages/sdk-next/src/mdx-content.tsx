/**
 * MdxContent: render a body that `prepareMdx` (from `@usegraft/sdk-next`)
 * prepared on the server.
 *
 * The Pages Router renders a page on the server and again in the browser, so
 * its component cannot be async and cannot carry the MDX compiler or a
 * database driver. `prepareMdx` runs in getStaticProps or getServerSideProps
 * and returns the body as a tree of plain JSON, which travels in the page's
 * props. This component turns the tree into elements on both sides. Nothing
 * in it is evaluated: it is the renderer `@usegraft/sdk-react` ships.
 *
 * Shipped as its own entry, `@usegraft/sdk-next/mdx`, so a page that imports
 * it pulls in no server code.
 */
export {
  MdxContent,
  type MdxComponents,
  type MdxContentProps,
  type MdxNode,
  type MdxTree,
} from "@usegraft/sdk-react/mdx";
