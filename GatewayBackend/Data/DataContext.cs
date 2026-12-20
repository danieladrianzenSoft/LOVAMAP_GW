using Microsoft.EntityFrameworkCore;
using Microsoft.AspNetCore.Identity.EntityFrameworkCore;
using Microsoft.AspNetCore.Identity;
using System.Text.Json;
using Data.Models;

namespace Data;

public partial class DataContext : IdentityDbContext<User, Role, string>
{
	public DataContext(DbContextOptions<DataContext> options) : base(options) {}
	public override DbSet<User> Users { get; set; }
	public DbSet<ScaffoldGroup> ScaffoldGroups { get; set; }
    public DbSet<Scaffold> Scaffolds { get; set; }
    public DbSet<Domain> Domains { get; set; }
    public DbSet<Job> Jobs { get; set; }
	public DbSet<Publication> Publications { get; set; }
    public DbSet<PublicationDataset> PublicationDatasets { get; set; }
    public DbSet<PublicationDatasetVersion> PublicationDatasetsVersions { get; set; }
    public DbSet<PublicationDatasetScaffold> PublicationDatasetScaffolds { get; set; }
    public DbSet<PublicationDatasetDescriptorRule> PublicationDatasetDescriptorRules { get; set; }
    public DbSet<PublicationDatasetFrozenDescriptor> PublicationDatasetFrozenDescriptors { get; set; }
	public DbSet<InputGroup> InputGroups { get; set; }
    public DbSet<ParticlePropertyGroup> ParticlePropertyGroups { get; set; }
    public DbSet<DescriptorType> DescriptorTypes { get; set; }
    public DbSet<GlobalDescriptor> GlobalDescriptors { get; set; }
    public DbSet<PoreDescriptor> PoreDescriptors { get; set; }
    public DbSet<OtherDescriptor> OtherDescriptors { get; set; }
	public DbSet<Tag> Tags { get; set; }
    public DbSet<Download> Downloads { get; set; }
    public DbSet<Image> Images { get; set; }
	public DbSet<DescriptorTypeDownload> DescriptorTypeDownloads { get; set; }
	public DbSet<ScaffoldDownload> ScaffoldDownloads { get; set; }
	public DbSet<ScaffoldTag> ScaffoldTags { get; set; }
    public DbSet<AISearch> AISearches { get; set; }
	public DbSet<ContentPage> ContentPages { get; set; }
	public DbSet<ContentSection> ContentSections { get; set; }
	public DbSet<ParticleComparisonLink> ParticleComparisonLinks { get; set; }

	protected override void OnModelCreating(ModelBuilder builder)
	{
		base.OnModelCreating(builder);

		// Customize table names for Identity entities
		builder.Entity<User>().ToTable("Users");
		builder.Entity<Role>().ToTable("Roles");
		builder.Entity<IdentityUserRole<string>>().ToTable("UserRoles");
		builder.Entity<IdentityUserClaim<string>>().ToTable("UserClaims");
		builder.Entity<IdentityUserLogin<string>>().ToTable("UserLogins");
		builder.Entity<IdentityRoleClaim<string>>().ToTable("RoleClaims");
        builder.Entity<IdentityUserToken<string>>().ToTable("UserTokens");
        
        builder.Entity<ScaffoldGroup>()
            .Property(x => x.Id)
            .ValueGeneratedOnAdd();

		// User to ScaffoldGroups relationship
        builder.Entity<User>()
            .HasMany(u => u.ScaffoldGroups)
            .WithOne(g => g.Uploader)
            .HasForeignKey(g => g.UploaderId)
			.OnDelete(DeleteBehavior.SetNull);

        // Scaffold Group to User relationship
        builder.Entity<ScaffoldGroup>()
            .HasOne(g => g.Uploader) // Each Experiment has one Uploader
            .WithMany(u => u.ScaffoldGroups) // A User has many Experiments
            .HasForeignKey(g => g.UploaderId) // ForeignKey in Experiment pointing to User
            .OnDelete(DeleteBehavior.SetNull); // Set ForeignKey to null on User deletion

        // User to Downloads relationship
        builder.Entity<User>()
            .HasMany(u => u.Downloads)
            .WithOne(d => d.Downloader)
            .HasForeignKey(d => d.DownloaderId)
			.OnDelete(DeleteBehavior.Cascade); 

		// Scaffold Group to Scaffold relationship
        builder.Entity<ScaffoldGroup>()
            .HasMany(g => g.Scaffolds)
            .WithOne(s => s.ScaffoldGroup)
            .HasForeignKey(s => s.ScaffoldGroupId)
			.OnDelete(DeleteBehavior.Cascade);

        builder.Entity<Scaffold>()
            .HasOne(s => s.ScaffoldGroup)
            .WithMany(g => g.Scaffolds)
            .HasForeignKey(s => s.ScaffoldGroupId)
            .OnDelete(DeleteBehavior.Cascade);

        // Scaffold to Job one-to-many relationship
        builder.Entity<Job>()
            .HasOne(j => j.Scaffold)
            .WithMany(s => s.Jobs)
            .HasForeignKey(j => j.ScaffoldId)
            .OnDelete(DeleteBehavior.SetNull);

        // Scaffold to latest job one-to-one relationship
        builder.Entity<Scaffold>()
            .HasOne(s => s.LatestJob)
            .WithOne()
            .HasForeignKey<Scaffold>(s => s.LatestJobId)
            .OnDelete(DeleteBehavior.Cascade);
        
        // Scaffold to User relationship
        builder.Entity<Scaffold>()
            .HasOne(g => g.Uploader) // Each Experiment has one Uploader
            .WithMany(u => u.Scaffolds) // A User has many Experiments
            .HasForeignKey(g => g.UploaderId) // ForeignKey in Experiment pointing to User
            .OnDelete(DeleteBehavior.SetNull); // Set ForeignKey to null on User deletion
        
        // Scaffold Group to User relationship
        builder.Entity<ScaffoldGroup>()
            .HasOne(g => g.Uploader) // Each Experiment has one Uploader
            .WithMany(u => u.ScaffoldGroups) // A User has many Experiments
            .HasForeignKey(g => g.UploaderId) // ForeignKey in Experiment pointing to User
            .OnDelete(DeleteBehavior.SetNull); // Set ForeignKey to null on User deletion

        // Job to user one-to-many relationship
        builder.Entity<Job>()
            .HasOne(j => j.Creator)
            .WithMany(u => u.JobsCreated)
            .HasForeignKey(u => u.CreatorId)
            .OnDelete(DeleteBehavior.Cascade);

        // Descriptors to job relationship
        builder.Entity<GlobalDescriptor>().HasIndex(d => d.JobId);

        builder.Entity<GlobalDescriptor>()
            .HasOne(g => g.Job)
            .WithMany(j => j.GlobalDescriptors)
            .HasForeignKey(g => g.JobId)
            .OnDelete(DeleteBehavior.Cascade);
        
        builder.Entity<PoreDescriptor>().HasIndex(d => d.JobId);
        
        builder.Entity<PoreDescriptor>()
            .HasOne(g => g.Job)
            .WithMany(j => j.PoreDescriptors)
            .HasForeignKey(g => g.JobId)
            .OnDelete(DeleteBehavior.Cascade);
        
        builder.Entity<OtherDescriptor>().HasIndex(d => d.JobId);
        
        builder.Entity<OtherDescriptor>()
            .HasOne(g => g.Job)
            .WithMany(j => j.OtherDescriptors)
            .HasForeignKey(g => g.JobId)
            .OnDelete(DeleteBehavior.Cascade);

        // Descriptors to scaffolds relationship
        builder.Entity<GlobalDescriptor>().HasIndex(d => d.ScaffoldId);

        builder.Entity<GlobalDescriptor>()
            .HasOne(g => g.Scaffold)
            .WithMany(s => s.GlobalDescriptors)
            .HasForeignKey(g => g.ScaffoldId)
            .OnDelete(DeleteBehavior.Cascade);
        
        builder.Entity<PoreDescriptor>().HasIndex(d => d.ScaffoldId);

        builder.Entity<PoreDescriptor>()
            .HasOne(g => g.Scaffold)
            .WithMany(j => j.PoreDescriptors)
            .HasForeignKey(g => g.ScaffoldId)
            .OnDelete(DeleteBehavior.Cascade);
        
        builder.Entity<OtherDescriptor>().HasIndex(d => d.ScaffoldId);
        
        builder.Entity<OtherDescriptor>()
            .HasOne(g => g.Scaffold)
            .WithMany(j => j.OtherDescriptors)
            .HasForeignKey(g => g.ScaffoldId)
            .OnDelete(DeleteBehavior.Cascade);

        // Job to Input Domain one-to-one relationship
        builder.Entity<Domain>()
            .HasOne(d => d.InputToJob)
            .WithOne(j => j.InputDomain)
            .HasForeignKey<Job>(d => d.InputDomainId)
			.OnDelete(DeleteBehavior.SetNull);

        // Output domain to Job one-to-many relationship
        builder.Entity<Domain>()
            .HasOne(d => d.ProducedByJob)
            .WithMany(j => j.OutputDomains)
            .HasForeignKey(d => d.ProducedByJobId)
            .OnDelete(DeleteBehavior.SetNull);

        // Configure Publication to Experiment relationship
        builder.Entity<ScaffoldGroupPublication>()
            .HasKey(sgp => new { sgp.ScaffoldGroupId, sgp.PublicationId });

        builder.Entity<ScaffoldGroupPublication>()
            .HasOne(sgp => sgp.ScaffoldGroup)
            .WithMany(sg => sg.ScaffoldGroupPublications)
            .HasForeignKey(sgp => sgp.ScaffoldGroupId);

        builder.Entity<ScaffoldGroupPublication>()
            .HasOne(sgp => sgp.Publication)
            .WithMany(p => p.ScaffoldGroupPublications)
            .HasForeignKey(sgp => sgp.PublicationId);
       
        // builder.Entity<Publication>()
        //     .HasMany(p => p.ScaffoldGroups)
        //     .WithOne(g => g.Publication)
        //     .HasForeignKey(g => g.PublicationId)
        //     .OnDelete(DeleteBehavior.SetNull);  // Set to null if the Publication is deleted

        builder.Entity<Publication>()
            .HasMany(p => p.DescriptorTypes)
            .WithOne(d => d.Publication)
            .HasForeignKey(p => p.PublicationId)
            .OnDelete(DeleteBehavior.SetNull);

        builder.Entity<Publication>()
            .HasOne(p => p.Uploader)
            .WithMany(d => d.PublicationsUploaded)
            .HasForeignKey(p => p.UploaderId)
            .OnDelete(DeleteBehavior.Cascade);

        // --- PublicationDataset ---
        builder.Entity<PublicationDataset>(b =>
        {
            b.HasKey(x => x.Id);

            b.Property(x => x.Name)
                .HasMaxLength(128)
                .IsRequired();

            b.HasOne(x => x.Publication)
                .WithMany(p => p.PublicationDatasets)
                .HasForeignKey(x => x.PublicationId)
                .OnDelete(DeleteBehavior.Cascade);

            b.HasIndex(x => new { x.PublicationId, x.Name });
        });

        builder.Entity<PublicationDatasetVersion>(b =>
        {
            b.HasKey(x => x.Id);

            b.HasOne(x => x.PublicationDataset)
                .WithMany(d => d.PublicationDatasetVersions)
                .HasForeignKey(x => x.PublicationDatasetId)
                .OnDelete(DeleteBehavior.Cascade);

            b.HasIndex(x => new { x.PublicationDatasetId, x.Version }).IsUnique();
        });


        // --- PublicationDatasetScaffold (composite PK) ---
        builder.Entity<PublicationDatasetScaffold>(b =>
        {
            b.HasKey(x => new { x.PublicationDatasetId, x.ScaffoldId });

            b.HasOne(x => x.PublicationDataset)
                .WithMany(d => d.PublicationDatasetScaffolds)
                .HasForeignKey(x => x.PublicationDatasetId)
                .OnDelete(DeleteBehavior.Cascade);

            b.HasOne(x => x.Scaffold)
                .WithMany(s => s.PublicationDatasetScaffolds)
                .HasForeignKey(x => x.ScaffoldId)
                .OnDelete(DeleteBehavior.Cascade);

            // Reverse lookups: "which datasets include this scaffold?"
            b.HasIndex(x => x.ScaffoldId);
        });

        // --- PublicationDatasetDescriptorRule (Dataset ↔ DescriptorType + Job selection) ---
        builder.Entity<PublicationDatasetDescriptorRule>(b =>
        {
            b.HasKey(x => new { x.PublicationDatasetId, x.DescriptorTypeId });

            b.HasOne(x => x.PublicationDataset)
                .WithMany(d => d.PublicationDatasetDescriptorRules)
                .HasForeignKey(x => x.PublicationDatasetId)
                .OnDelete(DeleteBehavior.Cascade);

            b.HasOne(x => x.DescriptorType)
                .WithMany(d => d.PublicationDatasetDescriptorRules)
                .HasForeignKey(x => x.DescriptorTypeId)
                .OnDelete(DeleteBehavior.Cascade);

            b.Property(x => x.JobMode).IsRequired();

            b.HasIndex(x => x.DescriptorTypeId);
        });

        builder.Entity<PublicationDatasetFrozenDescriptor>(b =>
        {
            b.HasKey(x => new { x.PublicationDatasetVersionId, x.ScaffoldId, x.DescriptorTypeId });

            b.HasOne(x => x.PublicationDatasetVersion)
                .WithMany(v => v.PublicationDatasetFrozenDescriptors)
                .HasForeignKey(x => x.PublicationDatasetVersionId)
                .OnDelete(DeleteBehavior.Cascade);
        });
		
		// One-to-One relationship between ScaffoldGroup and InputGroup          
        builder.Entity<ScaffoldGroup>()
            .HasOne(g => g.InputGroup)
            .WithOne(i => i.ScaffoldGroup)
            .HasForeignKey<InputGroup>(i => i.ScaffoldGroupId)
			.OnDelete(DeleteBehavior.Cascade);
        
        // One-to-Many relationship between ScaffoldGroup and Images
        builder.Entity<ScaffoldGroup>()
            .HasMany(s => s.Images)
            .WithOne(i => i.ScaffoldGroup)
            .HasForeignKey( s => s.ScaffoldGroupId)
            .OnDelete(DeleteBehavior.Cascade);
            
        builder.Entity<Image>()
            .HasOne(i => i.ScaffoldGroup)
            .WithMany(s => s.Images)
            .HasForeignKey(i => i.ScaffoldGroupId)
			.OnDelete(DeleteBehavior.Cascade);

        // One-to-Many relationship between Scaffold and Images
        builder.Entity<Scaffold>()
            .HasMany(s => s.Images)
            .WithOne(i => i.Scaffold)
            .HasForeignKey( s => s.ScaffoldId)
            .OnDelete(DeleteBehavior.Cascade);
            
        builder.Entity<Image>()
            .HasOne(i => i.Scaffold)
            .WithMany(s => s.Images)
            .HasForeignKey(i => i.ScaffoldId)
			.OnDelete(DeleteBehavior.Cascade);

        // One-to-Many relationship between Scaffold and Domains
        builder.Entity<Scaffold>()
            .HasMany(s => s.Domains)
            .WithOne(i => i.Scaffold)
            .HasForeignKey( s => s.ScaffoldId)
            .OnDelete(DeleteBehavior.Cascade);

        // One-to-Many relationship between Image and User (uploader)
        builder.Entity<User>()
            .HasMany(u => u.UploadedImages)
            .WithOne(i => i.Uploader)
            .HasForeignKey(i => i.UploaderId)
            .OnDelete(DeleteBehavior.Cascade);
            
        builder.Entity<Image>()
            .HasOne(i => i.Uploader)
            .WithMany(u => u.UploadedImages)
            .HasForeignKey(i => i.UploaderId)
			.OnDelete(DeleteBehavior.SetNull);

        // One-to-Many relationship between InputGroup and ParticlePropertyGroup
        builder.Entity<InputGroup>()
            .HasMany(i => i.ParticlePropertyGroups)
            .WithOne(p => p.InputGroup)
            .HasForeignKey(p => p.InputGroupId)
            .OnDelete(DeleteBehavior.Cascade);

        builder.Entity<InputGroup>()
            .Property(p => p.SizeDistribution)
            .HasColumnType("jsonb"); 
        
        builder.Entity<ParticlePropertyGroup>()
            .HasOne(p => p.InputGroup)
            .WithMany(i => i.ParticlePropertyGroups)
            .HasForeignKey(p => p.InputGroupId)
            .OnDelete(DeleteBehavior.Cascade);

        // DescriptorType relationships
        builder.Entity<DescriptorType>()
            .HasMany(d => d.GlobalDescriptors)
            .WithOne(g => g.DescriptorType)
            .HasForeignKey(g => g.DescriptorTypeId)
            .OnDelete(DeleteBehavior.Cascade);

        builder.Entity<DescriptorType>()
            .HasOne(d => d.Publication)
            .WithMany(p => p.DescriptorTypes)
            .HasForeignKey(g => g.PublicationId)
            .OnDelete(DeleteBehavior.SetNull);

        builder.Entity<DescriptorType>()
            .HasMany(d => d.PoreDescriptors)
            .WithOne(p => p.DescriptorType)
            .HasForeignKey(p => p.DescriptorTypeId)
            .OnDelete(DeleteBehavior.Cascade);

        builder.Entity<DescriptorType>()
            .HasMany(d => d.OtherDescriptors)
            .WithOne(o => o.DescriptorType)
            .HasForeignKey(o => o.DescriptorTypeId)
            .OnDelete(DeleteBehavior.Cascade);

        builder.Entity<PoreDescriptor>()
            .Property(p => p.Values)
            .HasColumnType("jsonb"); 

		builder.Entity<OtherDescriptor>()
            .Property(p => p.Values)
            .HasColumnType("jsonb");

		builder.Entity<Job>()
			.Property(j => j.RunConfiguration)
			.HasColumnType("jsonb");

		// A monolayer compared with a 3D segmentation. Deleting either job deletes the link.
		builder.Entity<ParticleComparisonLink>()
			.HasIndex(l => new { l.MonolayerJobId, l.SegmentationJobId })
			.IsUnique();
		builder.Entity<ParticleComparisonLink>().HasIndex(l => l.SegmentationJobId);
		builder.Entity<ParticleComparisonLink>()
			.HasOne(l => l.MonolayerJob)
			.WithMany()
			.HasForeignKey(l => l.MonolayerJobId)
			.OnDelete(DeleteBehavior.Cascade);
		builder.Entity<ParticleComparisonLink>()
			.HasOne(l => l.SegmentationJob)
			.WithMany()
			.HasForeignKey(l => l.SegmentationJobId)
			.OnDelete(DeleteBehavior.Cascade);

		// Many-to-Many: Scaffold to Tags
        builder.Entity<ScaffoldTag>()
            .HasKey(st => new { st.ScaffoldId, st.TagId });
        builder.Entity<ScaffoldTag>()
            .HasOne(st => st.Scaffold)
            .WithMany(s => s.ScaffoldTags)
            .HasForeignKey(st => st.ScaffoldId);
        builder.Entity<ScaffoldTag>()
            .HasOne(st => st.Tag)
            .WithMany(t => t.ScaffoldTags)
            .HasForeignKey(st => st.TagId);

		// Many-to-Many: Scaffold to Downloads
        builder.Entity<ScaffoldDownload>()
            .HasKey(sd => new { sd.ScaffoldId, sd.DownloadId });
        builder.Entity<ScaffoldDownload>()
            .HasOne(sd => sd.Scaffold)
            .WithMany(s => s.ScaffoldDownloads)
            .HasForeignKey(sd => sd.ScaffoldId);
        builder.Entity<ScaffoldDownload>()
            .HasOne(sd => sd.Download)
            .WithMany(d => d.ScaffoldDownloads)
            .HasForeignKey(sd => sd.DownloadId);

		// Configuring many-to-many relationships for DescriptorType and Download
        builder.Entity<DescriptorTypeDownload>()
            .HasKey(dtd => new { dtd.DescriptorTypeId, dtd.DownloadId });
        builder.Entity<DescriptorTypeDownload>()
            .HasOne(dtd => dtd.DescriptorType)
            .WithMany(dt => dt.DescriptorTypeDownloads)
            .HasForeignKey(dtd => dtd.DescriptorTypeId);
        builder.Entity<DescriptorTypeDownload>()
            .HasOne(dtd => dtd.Download)
            .WithMany(d => d.DescriptorTypeDownloads)
            .HasForeignKey(dtd => dtd.DownloadId);

		// ContentPage: unique slug index
		builder.Entity<ContentPage>()
			.HasIndex(p => p.Slug)
			.IsUnique();

		// ContentPage to ContentSection one-to-many
		builder.Entity<ContentPage>()
			.HasMany(p => p.Sections)
			.WithOne(s => s.ContentPage)
			.HasForeignKey(s => s.ContentPageId)
			.OnDelete(DeleteBehavior.Cascade);
	}
}
