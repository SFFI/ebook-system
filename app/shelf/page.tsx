import React from "react";
import { Navbar } from "@/components/Navbar";
import { ShelfManagerClient } from "@/components/client/ShelfManagerClient";
import { toPublicUser } from "@/lib/auth";
import { listShelfForUser } from "@/lib/reading";
import { requirePageUser } from "@/lib/session";

export default async function ShelfPage() {
  const user = await requirePageUser("/shelf");
  const publicUser = toPublicUser(user);
  const items = listShelfForUser(user);

  return (
    <div className="min-h-screen bg-slate-50">
      <Navbar user={publicUser} />
      <main className="mx-auto max-w-6xl px-4 py-8 sm:px-6 lg:px-8">
        <ShelfManagerClient initialItems={items} />
      </main>
    </div>
  );
}
