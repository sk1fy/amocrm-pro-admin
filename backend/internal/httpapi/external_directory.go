package httpapi

import (
	"context"
	"time"

	"github.com/google/uuid"

	"github.com/sk1fy/amocrm-pro-admin/internal/adapter"
	"github.com/sk1fy/amocrm-pro-admin/internal/employees"
	"github.com/sk1fy/amocrm-pro-admin/internal/managerplatform"
	wire "github.com/sk1fy/amocrm-pro-admin/internal/platformwire"
)

// The browser contract keeps Core rows intact and names the source of every
// item. A directory lookup failure can omit a display name, never the row.
type externalInstallationDTO struct {
	wire.ExternalInstallation
	Review managerInstallationReviewDTO `json:"review"`
}

type externalHistoryDTO struct {
	wire.ExternalHistory
	ActorName string `json:"actor_name,omitempty"`
}

type staffNames map[uuid.UUID][]*string

func (s staffNames) bind(id *uuid.UUID, out *string) {
	if id != nil {
		s[*id] = append(s[*id], out)
	}
}

func (s staffNames) resolve(ctx context.Context, store *employees.Store) {
	if len(s) == 0 || store == nil {
		return
	}
	ids := make([]uuid.UUID, 0, len(s))
	for id := range s {
		ids = append(ids, id)
	}
	names, err := store.DisplayNames(ctx, ids)
	if err != nil {
		return
	}
	for id, targets := range s {
		for _, dst := range targets {
			*dst = names[id]
		}
	}
}

func (s staffNames) external(row *wire.ExternalInstallation) *externalInstallationDTO {
	if row == nil {
		return nil
	}
	result := &externalInstallationDTO{ExternalInstallation: *row, Review: managerInstallationReviewDTO{
		Reviewed: row.Review.Reviewed, ReviewedBy: row.Review.ReviewedBy, ReviewedAt: utcPointer(row.Review.ReviewedAt),
	}}
	s.bind(result.Review.ReviewedBy, &result.Review.ReviewedByName)
	return result
}

func (s staffNames) history(items []wire.ExternalHistory) []externalHistoryDTO {
	rows := make([]externalHistoryDTO, len(items))
	for i, entry := range items {
		rows[i].ExternalHistory = entry
		s.bind(nullablePointer(entry.ActorId), &rows[i].ActorName)
	}
	return rows
}

func directorySources(snapshot time.Time) []adapter.SourceStatus {
	return []adapter.SourceStatus{{Backend: "platform", Status: adapter.SourceAvailable, ObservedAt: new(snapshot.UTC())}}
}

func externalBrowserDTO(ctx context.Context, store *employees.Store, data any) any {
	names := make(staffNames)
	defer names.resolve(ctx, store)
	switch value := data.(type) {
	case *managerplatform.DirectoryInstallations:
		type native struct {
			Source string                  `json:"source"`
			Core   *managerInstallationDTO `json:"core"`
		}
		rows := make([]any, len(value.Items))
		for i, row := range value.Items {
			if row.Core != nil {
				item := toManagerInstallationDTO(row.Core)
				names.bind(item.Review.ReviewedBy, &item.Review.ReviewedByName)
				rows[i] = native{Source: "core", Core: &item}
			} else {
				rows[i] = names.external(row.External)
			}
		}
		return struct {
			wire.WidgetDirectoryInstallations
			Items   []any                  `json:"items"`
			Sources []adapter.SourceStatus `json:"sources"`
		}{value.WidgetDirectoryInstallations, rows, directorySources(value.SnapshotAt)}
	case *managerplatform.DirectoryAccounts:
		type native struct {
			Source   string                   `json:"source"`
			Core     *wire.AccountSummary     `json:"core"`
			External *externalInstallationDTO `json:"external,omitempty"`
		}
		rows := make([]any, len(value.Items))
		for i, row := range value.Items {
			if row.Core != nil {
				rows[i] = native{Source: "core", Core: row.Core, External: names.external(row.External)}
			} else {
				rows[i] = names.external(row.External)
			}
		}
		return struct {
			wire.WidgetDirectoryAccounts
			Items   []any                  `json:"items"`
			Sources []adapter.SourceStatus `json:"sources"`
		}{value.WidgetDirectoryAccounts, rows, directorySources(value.SnapshotAt)}
	case *wire.ExternalInstallation:
		return names.external(value)
	case *wire.ExternalDetails:
		return struct {
			*wire.ExternalDetails
			Installation *externalInstallationDTO `json:"installation"`
			History      []externalHistoryDTO     `json:"history"`
		}{value, names.external(&value.Installation), names.history(value.History)}
	case *wire.ExternalInstallations:
		rows := make([]*externalInstallationDTO, len(value.Items))
		for i := range value.Items {
			rows[i] = names.external(&value.Items[i])
		}
		return struct {
			Items []*externalInstallationDTO `json:"items"`
		}{rows}
	case *wire.ExternalHistoryList:
		return struct {
			Items []externalHistoryDTO `json:"items"`
			Total int                  `json:"total"`
		}{names.history(value.Items), value.Total}
	default:
		return data
	}
}
