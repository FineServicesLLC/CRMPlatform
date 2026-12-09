# Asks App Store Connect whether the API key is accepted, before the long build starts.
# Prints only the HTTP status and Apple's error text, never the key.
require "openssl"
require "json"
require "base64"
require "net/http"

key_path, key_id, issuer_id = ARGV
abort "usage: check-apple-key.rb <p8 path> <key id> <issuer id>" unless key_path && key_id && issuer_id

def b64(data) = Base64.urlsafe_encode64(data, padding: false)

def token(key_path, key_id, issuer_id)
  key = OpenSSL::PKey.read(File.read(key_path))
  header = b64({ alg: "ES256", kid: key_id, typ: "JWT" }.to_json)
  now = Time.now.to_i
  claims = b64({ iss: issuer_id, iat: now, exp: now + 600, aud: "appstoreconnect-v1" }.to_json)
  der = key.sign(OpenSSL::Digest.new("SHA256"), "#{header}.#{claims}")
  r, s = OpenSSL::ASN1.decode(der).value.map { |n| n.value.to_s(2).rjust(32, "\0")[-32, 32] }
  "#{header}.#{claims}.#{b64(r + s)}"
end

uri = URI("https://api.appstoreconnect.apple.com/v1/apps?limit=1&fields[apps]=bundleId")
3.times do |attempt|
  request = Net::HTTP::Get.new(uri)
  request["Authorization"] = "Bearer #{token(key_path, key_id, issuer_id)}"
  response = Net::HTTP.start(uri.host, uri.port, use_ssl: true) { |http| http.request(request) }
  if response.code == "200"
    puts "Apple accepted the API key."
    exit 0
  end
  errors = (JSON.parse(response.body)["errors"] rescue []) || []
  detail = errors.map { |e| "#{e["code"]}: #{e["detail"]}" }.join(" | ")
  puts "Attempt #{attempt + 1}: Apple answered #{response.code}. #{detail}"
  sleep 30 if attempt < 2
end
puts "::error::Apple rejected the API key. The key file, its Key ID and the Issuer ID do not belong together, or the key was revoked."
exit 1
