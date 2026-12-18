-- Headers come from the environment (H_<name>=<value>); the result is one tab-separated line.
local headers = {}
-- /proc/self/environ and not `env`: the shell drops variables whose names hold a hyphen.
local f = io.open("/proc/self/environ", "rb")
for entry in f:read("*a"):gmatch("([^%z]+)") do
  local k, v = entry:match("^H_([^=]+)=(.*)$")
  if k then headers[k] = v end
end
f:close()
local vary_limit = os.getenv("VARY_LIMIT")
local vary_query = os.getenv("VARY_QUERY")
local n = 0
local id = 0

function setup(thread)
  thread:set("tid", id)
  id = id + 1
end

function request()
  local path = wrk.path
  if vary_limit then
    -- A response nobody shares: another limit every time, each above the feed's 186 rows.
    n = n + 1
    path = path .. "&limit=" .. (200 + (n * 7 + tid * 131) % 800)
  end
  return wrk.format("GET", path, headers)
end

local status = {}
function response(s)
  status[s] = (status[s] or 0) + 1
end

function done(summary, latency, requests)
  local secs = summary.duration / 1e6
  local e = summary.errors
  print(string.format(
    "RESULT\t%s\t%s\trps=%.0f\tp50_ms=%.2f\tp99_ms=%.2f\tmax_ms=%.1f\tkb_per_req=%.1f\terrors=connect:%d,read:%d,write:%d,timeout:%d,status:%d",
    os.getenv("LABEL"), os.getenv("NAME"), summary.requests / secs,
    latency:percentile(50) / 1000, latency:percentile(99) / 1000, latency.max / 1000,
    summary.bytes / math.max(1, summary.requests) / 1024,
    e.connect, e.read, e.write, e.timeout, e.status))
end
