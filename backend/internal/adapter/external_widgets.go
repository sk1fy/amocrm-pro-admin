package adapter

import (
	"context"
	"time"
)

// ExternalWidgetReader exposes diagnostics only, never contact or manager data.
type ExternalWidgetReader interface {
	ExternalWidgets(ctx context.Context, actor Actor, accountID *int64) ([]ExternalWidget, error)
}

type ExternalWidget struct {
	ProductCode    string     `json:"product_code"`
	Enabled        bool       `json:"enabled"`
	Rejected       int64      `json:"rejected"`
	LastReceivedAt *time.Time `json:"last_received_at"`
	WidgetVersion  *string    `json:"widget_version"`
}
