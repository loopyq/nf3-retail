import { getMe, serverApi } from "@/lib/server-api";
import type { Member } from "@/lib/types";
import MembersManager from "./MembersManager";

export const metadata = { title: "Сотрудники" };

export default async function MembersPage({ params }: { params: Promise<{ brand: string }> }) {
  const { brand } = await params;
  const [members, me] = await Promise.all([serverApi<Member[]>(`/b/${brand}/members/`), getMe()]);
  return <MembersManager brand={brand} members={members} myUsername={me.username} />;
}
