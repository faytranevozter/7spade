package config

import (
	"fmt"
	"log"
	"net/url"
	"os"
	"strconv"
	"strings"
	"time"

	"github.com/joho/godotenv"
)

type Config struct {
	Port                 string
	DatabaseURL          string
	JWTSecret            string
	MFAEncryptionKey     string
	FrontendOrigin       string
	SecureCookies        bool
	Environment          string
	AppTimezone          string
	BootstrapEmail       string
	BootstrapPassword    string
	BootstrapDisplayName string
	APIHealthURL         string
	WSHealthURL          string
	WSAdminURL           string
	WSAdminSecret        string
	OperationsLinks      map[string]string
	S3Endpoint           string
	S3Region             string
	S3Bucket             string
	S3AccessKeyID        string
	S3SecretAccessKey    string
	S3PublicURL          string
	S3UsePathStyle       bool
}

func Load() (*Config, error) {
	if err := godotenv.Load(); err != nil {
		log.Printf("config: no .env file found, using environment variables")
	}

	cfg := &Config{
		Port:                 getenv("PORT", "8082"),
		DatabaseURL:          os.Getenv("DATABASE_URL"),
		JWTSecret:            os.Getenv("ADMIN_JWT_SECRET"),
		MFAEncryptionKey:     os.Getenv("ADMIN_MFA_ENCRYPTION_KEY"),
		FrontendOrigin:       getenv("ADMIN_FRONTEND_ORIGIN", "http://localhost:5174"),
		SecureCookies:        getenvBool("ADMIN_SECURE_COOKIES"),
		Environment:          getenv("APP_ENV", "development"),
		AppTimezone:          getenv("APP_TIMEZONE", "UTC"),
		BootstrapEmail:       os.Getenv("ADMIN_BOOTSTRAP_EMAIL"),
		BootstrapPassword:    os.Getenv("ADMIN_BOOTSTRAP_PASSWORD"),
		BootstrapDisplayName: os.Getenv("ADMIN_BOOTSTRAP_NAME"),
		APIHealthURL:         os.Getenv("API_HEALTH_URL"),
		WSHealthURL:          os.Getenv("WS_HEALTH_URL"),
		WSAdminURL:           os.Getenv("WS_ADMIN_URL"),
		WSAdminSecret:        os.Getenv("WS_ADMIN_SERVICE_SECRET"),
		OperationsLinks: map[string]string{
			"metrics":     os.Getenv("OPERATIONS_METRICS_URL"),
			"logs":        os.Getenv("OPERATIONS_LOGS_URL"),
			"traces":      os.Getenv("OPERATIONS_TRACES_URL"),
			"deployments": os.Getenv("OPERATIONS_DEPLOYMENTS_URL"),
			"runbook":     os.Getenv("OPERATIONS_RUNBOOK_URL"),
		},
		S3Endpoint:        os.Getenv("S3_ENDPOINT"),
		S3Region:          getenv("S3_REGION", "us-east-1"),
		S3Bucket:          os.Getenv("S3_BUCKET"),
		S3AccessKeyID:     os.Getenv("S3_ACCESS_KEY_ID"),
		S3SecretAccessKey: os.Getenv("S3_SECRET_ACCESS_KEY"),
		S3PublicURL:       os.Getenv("S3_PUBLIC_URL"),
		S3UsePathStyle:    getenvBool("S3_USE_PATH_STYLE"),
	}
	if cfg.DatabaseURL == "" {
		return nil, fmt.Errorf("config: DATABASE_URL is required")
	}
	if _, err := time.LoadLocation(cfg.AppTimezone); err != nil {
		return nil, fmt.Errorf("config: invalid APP_TIMEZONE: %w", err)
	}
	if err := validateURLs(cfg); err != nil {
		return nil, err
	}
	return cfg, nil
}

func validateURLs(cfg *Config) error {
	for name, rawURL := range map[string]string{
		"API_HEALTH_URL": cfg.APIHealthURL,
		"WS_HEALTH_URL":  cfg.WSHealthURL,
		"WS_ADMIN_URL":   cfg.WSAdminURL,
	} {
		if rawURL == "" {
			continue
		}
		if err := validateURL(name, rawURL); err != nil {
			return err
		}
	}
	for name, rawURL := range cfg.OperationsLinks {
		if rawURL == "" {
			continue
		}
		if err := validateURL("OPERATIONS_"+strings.ToUpper(name)+"_URL", rawURL); err != nil {
			return err
		}
	}
	return nil
}

func validateURL(name, rawURL string) error {
	parsed, err := url.ParseRequestURI(rawURL)
	if err != nil || (parsed.Scheme != "http" && parsed.Scheme != "https") || parsed.Host == "" {
		return fmt.Errorf("config: %s must be an absolute HTTP(S) URL", name)
	}
	return nil
}

func (c *Config) ValidateServer() error {
	if c.JWTSecret == "" {
		return fmt.Errorf("config: ADMIN_JWT_SECRET is required")
	}
	if c.MFAEncryptionKey == "" {
		return fmt.Errorf("config: ADMIN_MFA_ENCRYPTION_KEY is required")
	}
	if c.Environment == "production" {
		for name, rawURL := range c.OperationsLinks {
			if rawURL == "" {
				return fmt.Errorf("config: OPERATIONS_%s_URL is required in production", strings.ToUpper(name))
			}
		}
	}
	return nil
}

func (c *Config) ValidateBootstrap() error {
	if c.BootstrapEmail == "" || c.BootstrapPassword == "" || c.BootstrapDisplayName == "" {
		return fmt.Errorf("config: ADMIN_BOOTSTRAP_EMAIL, ADMIN_BOOTSTRAP_PASSWORD, and ADMIN_BOOTSTRAP_NAME are required")
	}
	return nil
}

func getenv(key, fallback string) string {
	if value := os.Getenv(key); value != "" {
		return value
	}
	return fallback
}

func getenvBool(key string) bool {
	value := os.Getenv(key)
	if value == "" {
		return false
	}
	parsed, err := strconv.ParseBool(value)
	return err == nil && parsed
}
