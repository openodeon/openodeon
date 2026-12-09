#!/bin/sh
# Runs the site and Caddy images that the install's SSM parameters name. Run at boot by
# odeon-edge.service, and by a deploy through AWS Systems Manager (Run Command) after Terraform has
# changed the parameters. The site goes first and must answer before Caddy is touched; Caddy is
# recreated only when its image changed, which stops listening for about a second.
#
# /opt/odeon/edge.env holds what user-data wrote: region, parameter names, hostnames.
set -eu
cd /opt/odeon
# shellcheck source=/dev/null
. ./edge.env

param() {
  aws ssm get-parameter --region "$ODEON_AWS_REGION" --name "$1" --query Parameter.Value --output text
}

site_image=$(param "$ODEON_SITE_IMAGE_PARAMETER")
caddy_image=$(param "$ODEON_CADDY_IMAGE_PARAMETER")

# Caddy's memory limit: the machine's memory less 512 MiB for the site and the system.
caddy_memory=$(awk '/^MemTotal:/ { print int($2 / 1024) - 512 "m" }' /proc/meminfo)

# .env for compose.yml: edge.env plus the two images and the limit.
umask 077
{
  cat edge.env
  echo "ODEON_SITE_IMAGE=$site_image"
  echo "ODEON_CADDY_IMAGE=$caddy_image"
  echo "ODEON_CADDY_MEMORY=$caddy_memory"
} > .env.next
mv .env.next .env

# An image in a private ECR registry needs a login, which the instance role gives (edge.tf). The
# token lasts 12 hours: long enough for the pull below, and running containers do not need it.
export DOCKER_CONFIG=/opt/odeon/docker
for image in "$site_image" "$caddy_image"; do
  registry=${image%%/*}
  case "$registry" in
    *.dkr.ecr.*.amazonaws.com)
      aws ecr get-login-password --region "$(echo "$registry" | cut -d. -f4)" |
        docker login --username AWS --password-stdin "$registry" > /dev/null
      ;;
  esac
done

docker compose pull --quiet
# --wait: until the image's health check passes (GET /healthz on 127.0.0.1:3001).
if ! docker compose up -d --wait --wait-timeout 120 site; then
  docker compose logs --tail 50 site >&2 || true
  exit 1
fi

docker compose up -d --wait --wait-timeout 120 caddy
docker image prune -f > /dev/null
echo "edge running site $site_image and caddy $caddy_image"
