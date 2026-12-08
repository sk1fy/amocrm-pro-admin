package employees

import (
	"context"
	"errors"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"
	"github.com/sk1fy/amocrm-pro-admin/internal/audit"
	"github.com/sk1fy/amocrm-pro-admin/internal/auth"
)

// GrantPipelineReportDelete lets the operator provision the first holder in an
// existing installation without assigning the capability to other managers.
func (s *Access) GrantPipelineReportDelete(ctx context.Context, email string, event audit.Event) error {
	return s.transact(ctx, func(ctx context.Context, tx pgx.Tx) error {
		if err := lockManagerAccess(ctx, tx); err != nil {
			return err
		}
		var target uuid.UUID
		err := tx.QueryRow(ctx, `
			SELECT e.id FROM employees e JOIN manager_grants g ON g.employee_id=e.id
			WHERE e.email=$1 AND e.status='active' AND g.grant_code=$2
			FOR UPDATE OF e`, auth.NormalizeEmail(email), auth.GrantClientsRead).Scan(&target)
		if errors.Is(err, pgx.ErrNoRows) {
			return ErrStaffInvalid
		}
		if err != nil {
			return err
		}
		tag, err := tx.Exec(ctx, `INSERT INTO manager_grants (employee_id,grant_code)
			VALUES($1,$2) ON CONFLICT DO NOTHING`, target, auth.GrantPipelineReportDelete)
		if err != nil || tag.RowsAffected() == 0 {
			return err
		}
		if _, err := tx.Exec(ctx, `UPDATE employees SET manager_grants_version=manager_grants_version+1,
			manager_changed_at=now(),manager_changed_by=$2 WHERE id=$1`, target, event.EmployeeID); err != nil {
			return err
		}
		if err := s.sessions.ManagerRevokeAudienceTx(ctx, tx, target); err != nil {
			return err
		}
		event.Action = "manager.staff.grants"
		event.ObjectType = "employee"
		event.ObjectRef = "employee:" + target.String()
		event.Metadata = map[string]any{"audience": auth.Managers, "grant": auth.GrantPipelineReportDelete, "source": "cli"}
		return s.audit.RecordTx(ctx, tx, event)
	})
}
