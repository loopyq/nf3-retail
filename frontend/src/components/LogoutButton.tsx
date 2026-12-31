"use client";

import { LogOut } from "lucide-react";
import { clientApi } from "@/lib/client-api";

export default function LogoutButton() {
  async function logout() {
    try {
      await clientApi("/auth/logout/", { method: "POST" });
    } finally {
      // на главную: там и вход, и демо под другой ролью
      window.location.assign("/");
    }
  }
  return (
    <button type="button" className="btn btn-ghost icon-btn" onClick={logout} aria-label="Выйти" title="Выйти">
      <LogOut />
    </button>
  );
}
