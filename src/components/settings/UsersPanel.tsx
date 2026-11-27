import { useEffect, useMemo, useState } from "react";
import { useFormik } from "formik";
import * as Yup from "yup";
import { toast } from "sonner";
import { Loader2, Plus, UserPlus, Users } from "lucide-react";
import { Panel } from "../ui/Panel";
import { Button } from "../ui/Button";
import { Modal } from "../ui/Modal";
import { Input, Select } from "../ui/Field";
import { ErrorState, LoadingRows } from "../ui/AsyncState";
import { FormRow } from "./FormRow";
import { useAuth } from "../../context/AuthContext";
import { useFilters } from "../../context/FilterContext";
import { useMemberships, useOrganizationAgents } from "../../hooks/api/usePeople";
import { useInviteAgent, type AgentInvitation } from "../../hooks/api/useAgents";
import { useGeographicGrants } from "../../hooks/api/useSettings";
import { errorMessage, toApiError } from "../../services/errors";
import { cn } from "../../lib/cn";
import { isNigerianPhone, toE164 } from "../../lib/phone";


/** Organization roles, with their display labels. */
const ROLES = [
  { value: "admin", label: "Administrator" },
  { value: "manager", label: "Campaign Manager" },
  { value: "observer", label: "Observer" },
  { value: "agent", label: "Field Agent" },
] as const;

/** Staff (not agents) are invited from here; agents come from Agents & Structure. */
const INVITE_ROLES = ROLES.filter((r) => r.value === "manager" || r.value === "observer");

const roleLabel = (role: string) => ROLES.find((r) => r.value === role)?.label ?? role;

const lastLogin = (iso: string | null | undefined) =>
  iso ? new Date(iso).toLocaleString() : "—";

export function UsersPanel() {
  const { apiUser, activeOrganization } = useAuth();
  const { apiCampaign, stateUnits } = useFilters();
  const organizationId = activeOrganization?.organization.id;
  const membershipsQuery = useMemberships(organizationId);
  const grantsQuery = useGeographicGrants(apiCampaign?.id);
  const agentsQuery = useOrganizationAgents(organizationId);
  const [adding, setAdding] = useState(false);

  const memberships = useMemo(() => membershipsQuery.data ?? [], [membershipsQuery.data]);

  // Memberships carry each person's identity; the session fills in for the
  // signed-in user if their row arrives without one.
  const people = useMemo(() => {
    const map = new Map<string, { name: string | null; email: string | null; lastLoginAt: string | null }>();
    for (const m of memberships) {
      map.set(m.id, { name: m.name, email: m.email, lastLoginAt: m.last_login_at });
    }
    if (apiUser && activeOrganization) {
      const own = map.get(activeOrganization.membership.id);
      map.set(activeOrganization.membership.id, {
        name: own?.name ?? apiUser.name,
        email: own?.email ?? apiUser.email,
        lastLoginAt: own?.lastLoginAt ?? apiUser.last_login_at,
      });
    }
    return map;
  }, [memberships, apiUser, activeOrganization]);

  /** The unit each member's active grant points at. */
  const grantByMember = useMemo(() => {
    const map = new Map<string, string>();
    for (const g of grantsQuery.data ?? []) {
      if (!g.revoked_at && !map.has(g.membership_id)) map.set(g.membership_id, g.geographic_unit_id);
    }
    return map;
  }, [grantsQuery.data]);

  const stateNames = useMemo(() => new Map(stateUnits.map((s) => [s.id, s.name])), [stateUnits]);

  /**
   * Agents' home state, used when they have no grant. Home units below state
   * level can't be placed without walking the hierarchy, so they're left out.
   */
  const homeStateByMember = useMemo(() => {
    const states = new Set(stateUnits.map((s) => s.id));
    const map = new Map<string, string>();
    for (const a of agentsQuery.data ?? []) {
      if (a.home_geographic_unit_id && states.has(a.home_geographic_unit_id)) {
        map.set(a.membership_id, a.home_geographic_unit_id);
      }
    }
    return map;
  }, [agentsQuery.data, stateUnits]);

  return (
    <Panel
      title="Admins & Users"
      subtitle="Roles and state scope"
      icon={<Users className="h-4 w-4" />}
      action={
        <Button size="sm" variant="primary" onClick={() => setAdding(true)} disabled={!apiCampaign}>
          <Plus className="h-3.5 w-3.5" />
          Add user
        </Button>
      }
      bodyClassName="p-0"
    >
      {membershipsQuery.isLoading ? (
        <LoadingRows rows={4} />
      ) : membershipsQuery.isError ? (
        <ErrorState error={membershipsQuery.error} onRetry={() => membershipsQuery.refetch()} />
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full min-w-180 text-left text-[13px]">
            <thead>
              <tr className="border-b border-border text-[10px] uppercase tracking-wider text-muted-foreground">
                <th className="px-4 py-2.5 font-medium sm:px-5">Name</th>
                <th className="px-3 py-2.5 font-medium">Email</th>
                <th className="px-3 py-2.5 font-medium">Role</th>
                <th className="px-3 py-2.5 font-medium">State</th>
                <th className="px-3 py-2.5 font-medium sm:pr-5">Last login</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-border">
              {memberships.map((m) => {
                const person = people.get(m.id);
                const self = m.id === activeOrganization?.membership.id;
                const grantUnit = grantByMember.get(m.id);
                const stateId = grantUnit ?? homeStateByMember.get(m.id);
                const stateName = stateId ? stateNames.get(stateId) : undefined;
                return (
                  <tr key={m.id} className="transition-colors hover:bg-secondary/30">
                    <td className="px-4 py-2 font-medium sm:px-5">
                      {person?.name ?? (
                        <span className="font-normal text-muted-foreground">Name not provided</span>
                      )}
                      {self && <span className="ml-1.5 text-[10px] text-muted-foreground">(you)</span>}
                    </td>
                    <td className="px-3 py-2 text-xs text-muted-foreground">{person?.email ?? "—"}</td>
                    <td className="px-3 py-2 text-xs">{roleLabel(m.role)}</td>
                    <td
                      className="px-3 py-2 text-xs"
                      title={!grantUnit && stateName ? "Home state from their agent profile" : undefined}
                    >
                      {stateName ?? <span className="text-muted-foreground">—</span>}
                    </td>
                    <td className="px-3 py-2 text-xs text-muted-foreground sm:pr-5">
                      {lastLogin(person?.lastLoginAt)}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}

      <AddUserModal
        open={adding}
        onClose={() => setAdding(false)}
        onCreate={(invitation) =>
          toast.success("User created successfully.", {
            description: `An email invite has been sent to ${invitation.name} (${invitation.email}) to access their account.`,
          })
        }
      />
    </Panel>
  );
}

const EMPTY_USER = {
  fullName: "",
  email: "",
  phone: "",
  role: "observer",
};

function AddUserModal({
  open,
  onClose,
  onCreate,
}: {
  open: boolean;
  onClose: () => void;
  onCreate: (invitation: AgentInvitation) => void;
}) {
  const { activeOrganization } = useAuth();
  const { apiCampaign } = useFilters();
  const invite = useInviteAgent(activeOrganization?.organization.id);

  const formik = useFormik({
    initialValues: EMPTY_USER,
    validationSchema: Yup.object({
      fullName: Yup.string().trim().required("Full name is required."),
      email: Yup.string().trim().email("Enter a valid email address.").required("Email is required."),
      phone: Yup.string().test("ng-phone", "Enter a valid Nigerian phone number.", (v) =>
        v ? isNigerianPhone(v) : true,
      ),
      role: Yup.string()
        .oneOf(INVITE_ROLES.map((r) => r.value))
        .required(),
    }),
    onSubmit: async (values, helpers) => {
      try {
        const invitation = await invite.mutateAsync({
          name: values.fullName.trim(),
          email: values.email.trim(),
          role: values.role,
          phone: values.phone ? toE164(values.phone) : undefined,
          // Managers and observers are invited into a campaign.
          campaign_id: apiCampaign!.id,
        });
        onCreate(invitation);
        onClose();
      } catch (err) {
        const e = toApiError(err);
        const map: Record<string, string> = { name: "fullName", email: "email", phone: "phone", role: "role" };
        const placed = Object.entries(e.fieldErrors).filter(([k]) => map[k]);
        if (e.isValidation && placed.length) {
          for (const [k, msg] of placed) helpers.setFieldError(map[k], msg);
          helpers.setTouched(Object.fromEntries(placed.map(([k]) => [map[k], true])), false);
        } else {
          helpers.setStatus(errorMessage(e));
        }
      }
    },
  });

  // Reopening should never show the previous attempt's values or errors.
  useEffect(() => {
    if (open) formik.resetForm({ values: EMPTY_USER });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  function fieldError(name: keyof typeof formik.values) {
    return formik.touched[name] && formik.errors[name] ? formik.errors[name] : undefined;
  }

  const close = () => !formik.isSubmitting && onClose();

  return (
    <Modal
      open={open}
      onClose={close}
      title="Add user"
      description={`Invite a manager or observer to ${apiCampaign?.name ?? "this campaign"}. They receive an email invite to access their account.`}
      icon={<UserPlus className="h-4.5 w-4.5" />}
      footer={
        <div className="flex justify-end gap-2">
          <Button variant="outline" onClick={close} disabled={formik.isSubmitting}>
            Cancel
          </Button>
          <Button
            variant="primary"
            onClick={() => formik.handleSubmit()}
            disabled={formik.isSubmitting}
          >
            {formik.isSubmitting ? (
              <Loader2 className="h-4 w-4 animate-spin" />
            ) : (
              <UserPlus className="h-4 w-4" />
            )}
            {formik.isSubmitting ? "Inviting…" : "Invite user"}
          </Button>
        </div>
      }
    >
      <form onSubmit={formik.handleSubmit} className="grid gap-4 sm:grid-cols-2" noValidate>
        <FormRow
          label="Full name *"
          htmlFor="au-name"
          error={fieldError("fullName")}
          className="sm:col-span-2"
        >
          <Input
            id="au-name"
            name="fullName"
            autoComplete="name"
            value={formik.values.fullName}
            onChange={formik.handleChange}
            onBlur={formik.handleBlur}
            aria-invalid={!!fieldError("fullName")}
            className={cn(fieldError("fullName") && "border-destructive/60")}
          />
        </FormRow>

        <FormRow label="Email *" htmlFor="au-email" error={fieldError("email")}>
          <Input
            id="au-email"
            name="email"
            type="email"
            autoComplete="email"
            placeholder="name@smhp.ng"
            value={formik.values.email}
            onChange={formik.handleChange}
            onBlur={formik.handleBlur}
            aria-invalid={!!fieldError("email")}
            className={cn(fieldError("email") && "border-destructive/60")}
          />
        </FormRow>

        <FormRow label="Phone" htmlFor="au-phone" error={fieldError("phone")}>
          <Input
            id="au-phone"
            name="phone"
            type="tel"
            inputMode="tel"
            autoComplete="tel"
            placeholder="0803 123 4567"
            value={formik.values.phone}
            onChange={formik.handleChange}
            onBlur={formik.handleBlur}
            aria-invalid={!!fieldError("phone")}
            className={cn(fieldError("phone") && "border-destructive/60")}
          />
        </FormRow>

        <FormRow label="Role" htmlFor="au-role" error={fieldError("role")} className="sm:col-span-2">
          <Select
            id="au-role"
            name="role"
            value={formik.values.role}
            onChange={formik.handleChange}
            className="h-10 w-full"
          >
            {INVITE_ROLES.map((r) => (
              <option key={r.value} value={r.value}>
                {r.label}
              </option>
            ))}
          </Select>
        </FormRow>

        {typeof formik.status === "string" && (
          <p role="alert" className="text-[11px] text-destructive sm:col-span-2">
            {formik.status}
          </p>
        )}

        {/* Submit on Enter without a visible duplicate button. */}
        <button type="submit" className="hidden" tabIndex={-1} aria-hidden />
      </form>
    </Modal>
  );
}
