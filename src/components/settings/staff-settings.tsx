import React, { useState } from "react";
import {
  View,
  Text,
  TouchableOpacity,
  ActivityIndicator,
  Alert,
  Share,
} from "react-native";
import { UserPlus, RefreshCw, Share2, X } from "lucide-react-native";
import { useStaffList, useStaffInvites, type StaffMember } from "@/lib/hooks/use-staff";
import {
  createStaffInvite,
  revokeStaffInvite,
  setStaffActive,
  setStaffRole,
  type StaffInvite,
} from "@/lib/staff/staff-actions";
import type { StaffRole } from "@/lib/sqlite/session";

function Initials({ name, size = 40 }: { name: string; size?: number }) {
  const initials = (name || "U")
    .split(" ")
    .map((w) => w[0])
    .slice(0, 2)
    .join("")
    .toUpperCase();
  const hue = (name || "U").split("").reduce((acc, c) => acc + c.charCodeAt(0), 0) % 360;

  return (
    <View
      style={{
        width: size,
        height: size,
        borderRadius: size / 2,
        backgroundColor: `hsl(${hue}, 45%, 78%)`,
        alignItems: "center",
        justifyContent: "center",
      }}
    >
      <Text style={{ fontSize: size * 0.33, fontWeight: "700", color: `hsl(${hue}, 45%, 28%)` }}>
        {initials}
      </Text>
    </View>
  );
}

function RoleBadge({ role, label }: { role: StaffRole; label: string }) {
  const style =
    role === "owner"
      ? "bg-primary"
      : role === "manager"
      ? "bg-muted border border-border"
      : "bg-card border border-border";
  const text = role === "owner" ? "text-primary-foreground" : "text-foreground";

  return (
    <View className={`rounded-md px-2 py-0.5 ${style}`}>
      <Text className={`text-[10px] font-heading tracking-wide ${text}`}>
        {label.toUpperCase()}
      </Text>
    </View>
  );
}

function expiresIn(iso: string): string {
  const ms = new Date(iso).getTime() - Date.now();
  if (ms <= 0) return "Expired";
  const hours = Math.floor(ms / 3_600_000);
  const minutes = Math.floor((ms % 3_600_000) / 60_000);
  return hours > 0 ? `Expires in ${hours}h ${minutes}m` : `Expires in ${minutes}m`;
}

/** Mirrors the server rules (the server enforces them again). */
function canManage(myRole: StaffRole, target: StaffMember): boolean {
  if (target.is_me || target.role === "owner") return false;
  if (myRole === "owner") return true;
  if (myRole === "manager") return target.role === "cashier";
  return false;
}

export function StaffSettings() {
  const { members, me, loading, refreshing, refreshError, reload, refresh } = useStaffList();
  const canInvite = me?.role === "owner" || me?.role === "manager";
  const { invites, loading: invitesLoading, error: invitesError, reload: reloadInvites, setInvites } =
    useStaffInvites(me?.shopId ?? null, !!canInvite);

  const [creating, setCreating] = useState(false);
  const [busyId, setBusyId] = useState<string | null>(null);

  const showError = (title: string, err: unknown) =>
    Alert.alert(title, err instanceof Error ? err.message : "Something went wrong.");

  const handleInvite = async () => {
    if (!me || creating) return;
    setCreating(true);
    try {
      const invite = await createStaffInvite(me.shopId);
      setInvites((prev: StaffInvite[]) => [invite, ...prev]);
    } catch (err) {
      showError("Could not create invite", err);
    } finally {
      setCreating(false);
    }
  };

  const handleShare = async (invite: StaffInvite) => {
    try {
      await Share.share({
        message:
          `Your Zelshop invite code is ${invite.invite_code}. ` +
          `Open the app, choose "Join a Shop" and enter it. It expires in 24 hours.`,
      });
    } catch {
      // the user closed the share sheet
    }
  };

  const handleRevoke = async (invite: StaffInvite) => {
    try {
      await revokeStaffInvite(invite.invite_id);
      setInvites((prev: StaffInvite[]) => prev.filter((i) => i.invite_id !== invite.invite_id));
    } catch (err) {
      showError("Could not revoke invite", err);
    }
  };

  const run = async (member: StaffMember, task: () => Promise<void>, errorTitle: string) => {
    setBusyId(member.staff_id);
    try {
      await task();
      await reload();
    } catch (err) {
      showError(errorTitle, err);
    } finally {
      setBusyId(null);
    }
  };

  const toggleActive = (member: StaffMember) => {
    if (!member.is_active) {
      run(member, () => setStaffActive(member.staff_id, true), "Could not reactivate");
      return;
    }
    Alert.alert(
      `Deactivate ${member.full_name}?`,
      "They will no longer be able to open this shop. Sales they have not uploaded yet may be rejected.",
      [
        { text: "Cancel", style: "cancel" },
        {
          text: "Deactivate",
          style: "destructive",
          onPress: () =>
            run(member, () => setStaffActive(member.staff_id, false), "Could not deactivate"),
        },
      ]
    );
  };

  const openActions = (member: StaffMember) => {
    if (!me || !canManage(me.role, member)) return;

    const buttons: { text: string; style?: "cancel" | "destructive"; onPress?: () => void }[] = [];

    if (me.role === "owner") {
      const next = member.role === "manager" ? "Cashier" : "Admin";
      buttons.push({
        text: `Make ${next}`,
        onPress: () => run(member, () => setStaffRole(member.staff_id, next), "Could not change role"),
      });
    }
    buttons.push({
      text: member.is_active ? "Deactivate" : "Reactivate",
      style: member.is_active ? "destructive" : undefined,
      onPress: () => toggleActive(member),
    });
    buttons.push({ text: "Cancel", style: "cancel" });

    Alert.alert(member.full_name, `${member.role_name} · ${member.is_active ? "Active" : "Deactivated"}`, buttons);
  };

  if (loading) {
    return (
      <View className="items-center justify-center py-12">
        <ActivityIndicator size="small" color="#111827" />
      </View>
    );
  }

  if (!me) {
    return (
      <View className="items-center py-10 px-4">
        <Text className="text-sm text-muted-foreground font-primary text-center">
          No shop found on this phone.
        </Text>
      </View>
    );
  }

  return (
    <View className="gap-5 px-4 pb-4">
      {/* Header */}
      <View className="flex-row items-center justify-between">
        <View className="flex-1 pr-3">
          <Text className="text-base text-foreground font-heading">Your team</Text>
          <Text className="text-xs text-muted-foreground font-primary mt-0.5">
            {members.filter((m) => m.is_active).length} active · {members.length} total
          </Text>
        </View>
        <TouchableOpacity
          onPress={refresh}
          disabled={refreshing}
          activeOpacity={0.7}
          className="flex-row items-center gap-1.5 h-9 px-3 rounded-xl border border-border bg-card"
        >
          {refreshing ? (
            <ActivityIndicator size="small" color="#111827" />
          ) : (
            <RefreshCw size={14} color="#6b7280" />
          )}
          <Text className="text-xs font-semibold text-foreground font-secondary">Refresh</Text>
        </TouchableOpacity>
      </View>

      {refreshError && (
        <Text className="text-xs text-amber-700 font-secondary">{refreshError}</Text>
      )}

      {/* Invites (owner / admin) */}
      {canInvite && (
        <View className="gap-3">
          <TouchableOpacity
            onPress={handleInvite}
            disabled={creating}
            activeOpacity={0.8}
            className={`h-11 rounded-xl flex-row items-center justify-center gap-2 ${
              creating ? "bg-muted" : "bg-primary"
            }`}
          >
            {creating ? (
              <ActivityIndicator size="small" color="#ffffff" />
            ) : (
              <UserPlus size={16} color="#ffffff" />
            )}
            <Text className="text-sm font-semibold text-primary-foreground font-secondary">
              {creating ? "Creating code..." : "Invite staff"}
            </Text>
          </TouchableOpacity>

          {invitesError && (
            <Text className="text-xs text-destructive font-secondary">{invitesError}</Text>
          )}

          {invites.length > 0 && (
            <View className="gap-2">
              <Text className="text-[11px] font-bold uppercase tracking-widest text-muted-foreground font-secondary">
                Active invite codes
              </Text>
              {invites.map((invite) => (
                <View
                  key={invite.invite_id}
                  className="flex-row items-center justify-between rounded-2xl border border-border bg-card px-4 py-3"
                >
                  <View>
                    <Text className="text-xl tracking-[4px] text-foreground font-heading">
                      {invite.invite_code}
                    </Text>
                    <Text className="text-[11px] text-muted-foreground font-primary mt-0.5">
                      {expiresIn(invite.expires_at)}
                    </Text>
                  </View>
                  <View className="flex-row items-center gap-2">
                    <TouchableOpacity
                      onPress={() => handleShare(invite)}
                      hitSlop={8}
                      className="h-9 w-9 rounded-xl border border-border items-center justify-center"
                    >
                      <Share2 size={15} color="#111827" />
                    </TouchableOpacity>
                    <TouchableOpacity
                      onPress={() => handleRevoke(invite)}
                      hitSlop={8}
                      className="h-9 w-9 rounded-xl border border-border items-center justify-center"
                    >
                      <X size={15} color="#ef4444" />
                    </TouchableOpacity>
                  </View>
                </View>
              ))}
            </View>
          )}

          {invitesLoading && invites.length === 0 && (
            <ActivityIndicator size="small" color="#9ca3af" />
          )}
          {!invitesLoading && invitesError && (
            <TouchableOpacity onPress={reloadInvites}>
              <Text className="text-xs underline text-muted-foreground font-secondary">
                Try again
              </Text>
            </TouchableOpacity>
          )}
        </View>
      )}

      {/* Members */}
      <View className="gap-2">
        {members.length === 0 ? (
          <Text className="text-sm text-muted-foreground font-primary text-center py-6">
            No staff found yet. Tap Refresh to download your team.
          </Text>
        ) : (
          members.map((member) => {
            const manageable = canManage(me.role, member);
            const busy = busyId === member.staff_id;

            return (
              <TouchableOpacity
                key={member.staff_id}
                disabled={!manageable || busy}
                onPress={() => openActions(member)}
                activeOpacity={0.7}
                className={`flex-row items-center gap-3 rounded-2xl border border-border bg-card px-4 py-3 ${
                  member.is_active ? "" : "opacity-60"
                }`}
              >
                <Initials name={member.full_name} />
                <View className="flex-1 min-w-0">
                  <View className="flex-row items-center gap-2">
                    <Text className="text-sm text-foreground font-heading flex-shrink" numberOfLines={1}>
                      {member.full_name}
                      {member.is_me ? " (You)" : ""}
                    </Text>
                  </View>
                  <Text className="text-xs text-muted-foreground font-primary mt-0.5" numberOfLines={1}>
                    {member.phone || "No phone number"}
                  </Text>
                  <View className="flex-row items-center gap-2 mt-1.5">
                    <RoleBadge role={member.role} label={member.role_name} />
                    {!member.is_active && (
                      <View className="rounded-md px-2 py-0.5 bg-red-50 border border-red-100">
                        <Text className="text-[10px] font-heading text-red-700">DEACTIVATED</Text>
                      </View>
                    )}
                  </View>
                </View>
                {busy ? (
                  <ActivityIndicator size="small" color="#111827" />
                ) : manageable ? (
                  <Text className="text-xs text-muted-foreground font-secondary">Manage</Text>
                ) : null}
              </TouchableOpacity>
            );
          })
        )}
      </View>

      <Text className="text-[11px] text-muted-foreground font-primary">
        Invites and access changes need an internet connection. New members appear here after
        they join and you tap Refresh.
      </Text>
    </View>
  );
}