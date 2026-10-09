import { CacheFactory, Collection, LimitedCollection } from "discord.js";

/** Preserves managers whose caches Discord.js requires for normal operation. */
export function createUncachedFactory(): CacheFactory {
    const required = new Set(["GuildManager", "ChannelManager", "GuildChannelManager", "RoleManager", "PermissionOverwriteManager"]);
    return manager => {
        if (required.has(manager.name)) return new Collection();
        if (manager.name === "GuildMemberManager") {
            return new LimitedCollection({ maxSize: 0, keepOverLimit: (member: any) => member.id === member.client.user?.id });
        }
        return new LimitedCollection({ maxSize: 0 });
    };
}
