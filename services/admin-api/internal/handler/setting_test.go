package handler

import (
	"encoding/json"
	"testing"
)

func TestValidSettingValue(t *testing.T) {
	tests := []struct {
		name        string
		settingType string
		value       string
		want        bool
	}{
		{name: "boolean", settingType: "boolean", value: `true`, want: true},
		{name: "boolean rejects string", settingType: "boolean", value: `"true"`},
		{name: "integer", settingType: "integer", value: `42`, want: true},
		{name: "integer rejects decimal", settingType: "integer", value: `4.2`},
		{name: "float", settingType: "float", value: `4.2`, want: true},
		{name: "string", settingType: "string", value: `"value"`, want: true},
		{name: "options selected value", settingType: "options", value: `"one"`, want: true},
		{name: "options rejects array", settingType: "options", value: `["one","two"]`},
		{name: "options rejects object", settingType: "options", value: `{"choices":["one"]}`},
		{name: "unknown type", settingType: "unknown", value: `true`},
	}
	for _, test := range tests {
		t.Run(test.name, func(t *testing.T) {
			if got := validSettingValue(test.settingType, json.RawMessage(test.value)); got != test.want {
				t.Fatalf("validSettingValue(%q, %s) = %v, want %v", test.settingType, test.value, got, test.want)
			}
		})
	}
}

func TestValidSpadesSetting(t *testing.T) {
	tests := []struct {
		name  string
		key   string
		value string
		want  bool
	}{
		{name: "welcome amount valid", key: "spades_welcome_amount", value: `25`, want: true},
		{name: "welcome amount zero", key: "spades_welcome_amount", value: `0`, want: true},
		{name: "welcome amount max", key: "spades_welcome_amount", value: `1000000000`, want: true},
		{name: "welcome amount negative", key: "spades_welcome_amount", value: `-1`},
		{name: "welcome amount too large", key: "spades_welcome_amount", value: `1000000001`},
		{name: "welcome amount rejects bool", key: "spades_welcome_amount", value: `true`},
		{name: "welcome enabled true", key: "spades_welcome_enabled", value: `true`, want: true},
		{name: "welcome enabled false", key: "spades_welcome_enabled", value: `false`, want: true},
		{name: "welcome enabled rejects int", key: "spades_welcome_enabled", value: `1`},
		{name: "unknown key", key: "spades_other", value: `25`},
	}
	for _, test := range tests {
		t.Run(test.name, func(t *testing.T) {
			if got := validSpadesSetting(test.key, json.RawMessage(test.value)); got != test.want {
				t.Fatalf("validSpadesSetting(%q, %s) = %v, want %v", test.key, test.value, got, test.want)
			}
		})
	}
}
