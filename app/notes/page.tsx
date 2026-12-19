import React from "react";
import { Navbar } from "@/components/Navbar";
import { NotesHubClient } from "@/components/client/NotesHubClient";
import { toPublicUser } from "@/lib/auth";
import { listNotesForUser } from "@/lib/reading";
import { requirePageUser } from "@/lib/session";

export default async function NotesPage() {
  const user = await requirePageUser("/notes");
  const publicUser = toPublicUser(user);
  const notes = listNotesForUser(user);

  return (
    <div className="min-h-screen bg-slate-50">
      <Navbar user={publicUser} />
      <main className="mx-auto max-w-6xl px-4 py-8 sm:px-6 lg:px-8">
        <NotesHubClient initialNotes={notes} />
      </main>
    </div>
  );
}
