/**
 * Tabs — Base UI. The segmented controls (editor mode, list filters) and the
 * inspector's tabs.
 *
 * `Tabs.Indicator` is the reason to use the primitive: Base UI measures the
 * active tab and exposes its position/size as CSS variables, so the moving
 * highlight is one transformed element rather than a background swap on each
 * button — which is both smoother and interruptible mid-slide.
 */
import { Tabs as TabsPrimitive } from "@base-ui-components/react/tabs";
import { cx } from "../../lib/cn";

export const Tabs = TabsPrimitive.Root;

/**
 * `segmented` is the pill control. `plain` adds no look of its own, for tabs
 * styled by the caller's class, such as the inspector's row of tabs.
 */
export type TabsVariant = "segmented" | "plain";

export function TabsList({
  className,
  variant = "segmented",
  ...props
}: TabsPrimitive.List.Props & { variant?: TabsVariant }) {
  return (
    <TabsPrimitive.List
      data-slot="tabs-list"
      className={cx(variant === "segmented" && "segmented", className)}
      {...props}
    />
  );
}

export function TabsTrigger({
  className,
  variant = "segmented",
  ...props
}: TabsPrimitive.Tab.Props & { variant?: TabsVariant }) {
  return (
    <TabsPrimitive.Tab
      data-slot="tabs-trigger"
      className={cx(variant === "segmented" && "segmented-tab", className)}
      {...props}
    />
  );
}

export function TabsIndicator({ className, ...props }: TabsPrimitive.Indicator.Props) {
  return (
    <TabsPrimitive.Indicator
      data-slot="tabs-indicator"
      className={cx("segmented-indicator", className)}
      {...props}
    />
  );
}

export function TabsContent({ className, ...props }: TabsPrimitive.Panel.Props) {
  return <TabsPrimitive.Panel data-slot="tabs-content" className={className} {...props} />;
}
