import { sportIcon } from "~/lib/sport-labels";

export function SportIcon({
  type,
  className = "size-5",
}: {
  type: string | null | undefined;
  className?: string;
}) {
  const Icon = sportIcon(type);
  return <Icon className={className} aria-hidden />;
}
